import asyncio
import json
import os
import shutil
from contextlib import asynccontextmanager
from pathlib import Path
from time import monotonic, time
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, Body, FastAPI, HTTPException, Query, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse

from .const import VERSION
from .fleet import Fleet
from .logs import drain_logs, log
from .models import (
    ApiPath,
    ApiSort,
    DeviceSettings,
    ImageTaskInfo,
    LLMTaskInfo,
    SystemSettings,
    TranscodeSettings,
    TranslatorSettings,
    VideoInfo,
    VideoTaskInfo,
    VirtualDeviceSettings,
)
from .path import (
    absolute_directory,
    manager_listing,
    mapping_challenges,
    path_router,
    sorted_listing,
    verify_challenge,
)
from .probe import multivideo_args, probe_batch, probe_task
from .queue import SETUP_PENDING, Queue, input_paths, outputs, sources, translation_task
from .scheduler import duration, placements, remaining, stage, stage_estimate, task_id
from .storage import waiting_table


def report_loop_failure(task):
    if not task.cancelled() and (error := task.exception()):
        log.error("%s stopped unexpectedly", task.get_name(), exc_info=error)


async def maintain_queue():
    # Maintenance returns only after a safe close has drained the entire fleet.
    await queue.maintain()
    log.info("All workers offline; exiting manager")
    app.state.safe_closed = True
    app.state.server.should_exit = True
    queue.notify_waiting()


@asynccontextmanager
async def lifespan(app):
    global queue, fleet
    app.state.safe_closed = False
    queue = Queue(debug=getattr(app.state, "debug", False))
    fleet = Fleet(queue)
    tasks = []
    try:
        await fleet.start()
        if queue.debug:
            from .debug import seed

            seed(queue)
            queue.refresh()
        else:
            tasks.append(asyncio.create_task(maintain_queue(), name="Queue maintenance"))
            tasks.append(
                asyncio.create_task(queue.estimator.train(queue.refresh), name="ETA training")
            )
            for task in tasks:
                task.add_done_callback(report_loop_failure)
        log.info("Manager %s ready (log level %s)", VERSION, queue.system.log_level)
        yield
    finally:
        log.info("Manager shutting down")
        await fleet.stop()
        tasks.extend(queue.background.values())
        tasks.extend(queue.checks.values())
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        queue.db.close()
        await drain_logs()


app = FastAPI(
    title="SVT-AV1 Manager",
    version=VERSION,
    lifespan=lifespan,
    docs_url="/web/docs",
    redoc_url="/web/redoc",
    openapi_url="/web/openapi.json",
    swagger_ui_oauth2_redirect_url="/web/docs/oauth2-redirect",
)
api = APIRouter(prefix="/web")
api.include_router(path_router)
app.add_middleware(
    CORSMiddleware,
    allow_origins=os.getenv("SVT_UI_ORIGIN", "http://localhost:38889,http://127.0.0.1:38889").split(
        ","
    ),
    allow_methods=["GET", "POST", "PUT", "DELETE"],
    allow_headers=["Content-Type"],
)


@app.exception_handler(ValueError)
@app.exception_handler(FileNotFoundError)
async def invalid(_, error):
    return JSONResponse({"detail": str(error)}, status_code=422)


@api.get("/health")
async def health():
    devices = queue.all_devices()
    pool = queue.pool(devices)
    now = time()
    active = set()
    supported = set()
    pending_setup = {d["id"] for d in devices if d.get("setup_pending")}
    for worker in pool.values():
        if worker["id"] in pending_setup:
            continue
        supported.update(worker["kinds"])
        if worker["available"] and (not worker["deadline"] or worker["deadline"] > now):
            active.update(
                worker["kinds"] - {"llm"} if worker.get("llm_blocked") else worker["kinds"]
            )
    probe = None if shutil.which("ffprobe") else "Install ffprobe on the manager."
    media = None if "video" in supported else "Set up an SVT-AV1 worker."
    whisper = None if "whisper" in supported else "Configure a Whisper worker."
    workers = queue.llm_workers(devices, pool)
    translation = None if workers else "Configure an LLM worker."
    return {
        "status": "ok",
        "closing": queue.closing,
        "manual_stop": [
            pool[d["id"]]["name"]
            for d in devices
            if not d["virtual"] and d["online"] and not d["can_stop"]
        ],
        "active": sorted(active),
        "media_workers": [
            dict(
                id=d["id"],
                name=pool[d["id"]]["name"],
                online=d["online"],
                paused=d["paused"],
                kinds=sorted(pool[d["id"]]["kinds"] - {"llm"}),
            )
            for d in devices
            if d["id"] not in pending_setup and pool[d["id"]]["kinds"] - {"llm"}
        ],
        "llm_workers": workers,
        "llm_default": queue.translator.default_worker_id,
        "functions": dict(
            ffmpeg=probe,
            video=probe or media,
            image=probe or media,
            whisper=probe or whisper,
            translator=translation,
            auto_translator=translation,
        ),
    }


@api.put("/shutdown")
async def safe_close():
    if queue.debug or not hasattr(app.state, "server"):
        raise HTTPException(409, "Safe close requires the standard manager outside preview mode.")
    queue.set_closing(True)


@api.delete("/shutdown")
async def cancel_close():
    if app.state.safe_closed:
        raise HTTPException(409, "The manager is already exiting.")
    queue.set_closing(False)


@api.post("/health/recheck")
async def recheck():
    queue.recheck.update(d["id"] for d in queue.devices())
    queue.notify_waiting(forecast_only=True)


@api.get("/settings/system")
async def system():
    return queue.system


@api.post("/settings/system")
async def save_system(settings: SystemSettings):
    return queue.save("system", settings)


@api.get("/settings/transcode")
async def transcode():
    return queue.transcode


@api.post("/settings/transcode")
async def save_transcode(settings: TranscodeSettings):
    return queue.save("transcode", settings)


@api.get("/settings/translator")
async def translator():
    settings = queue.translator
    if settings.llm_key:
        parts = settings.llm_key.split(";")
        if len(parts) >= 2 and parts[1]:
            parts[1] = "••••••••"
        return settings.model_copy(update={"llm_key": ";".join(parts)})
    return settings


def validate_llm_worker(worker_id: str | None, settings: TranslatorSettings):
    if worker_id is not None:
        worker = queue.pool(translator=settings).get(worker_id)
        if not worker or "llm" not in worker["kinds"]:
            raise ValueError("Choose a configured LLM worker")


@api.post("/settings/translator")
async def save_translator(settings: TranslatorSettings):
    parts = (settings.llm_key or "").split(";")
    if len(parts) >= 2 and parts[1] == "••••••••":
        previous = (queue.translator.llm_key or "").split(";")
        if len(previous) < 2 or previous[0] != parts[0]:
            raise ValueError("Enter the API key for the new provider URL")
        parts[1] = previous[1]
        settings.llm_key = ";".join(parts)
    validate_llm_worker(settings.default_worker_id, settings)
    queue.save("translator", settings)
    return await translator()


@api.get("/devices")
async def devices():
    return queue.all_devices()


@api.post("/devices/virtual")
async def add_virtual(config: VirtualDeviceSettings):
    if not config.api_key:
        raise ValueError("Enter an API key")
    with queue.db:
        queue.db.execute(
            "INSERT INTO virtual_devices(id,alias,base_url,api_key,model) VALUES(?,?,?,?,?)",
            (str(uuid4()), config.alias, str(config.base_url), config.api_key, config.model),
        )
    queue.refresh()


@api.put("/devices/virtual/{device}")
async def configure_virtual(device: str, config: VirtualDeviceSettings):
    base_url = str(config.base_url)
    with queue.db:
        previous = queue.db.execute(
            "SELECT base_url FROM virtual_devices WHERE id=?", (device,)
        ).fetchone()
        if not previous:
            raise HTTPException(404, "Unknown virtual device")
        if not config.api_key and base_url != previous["base_url"]:
            raise ValueError("Enter the API key for the new provider URL")
        queue.db.execute(
            """UPDATE virtual_devices SET alias=?,base_url=?,model=?,
               api_key=COALESCE(NULLIF(?,''),api_key) WHERE id=?""",
            (config.alias, base_url, config.model, config.api_key, device),
        )
    queue.refresh()


@api.post("/devices/pair")
async def invite(alias: str = Body(default="", embed=True)):
    return fleet.invite(alias)


@api.post("/devices/pair/{device}")
async def pairing_status(device: str):
    if fleet.refresh_invite(device):
        return {"status": "waiting"}
    paired = next((d for d in queue.devices() if d["id"] == device), None)
    return {"status": "paired", "device": paired} if paired else {"status": "inactive"}


@api.delete("/devices/pair/{device}")
async def cancel_invite(device: str):
    fleet.cancel_invite(device)


@api.put("/devices/{device}/name")
async def rename_device(device: str, name: str = Body(embed=True)):
    with queue.db:
        if not queue.db.execute(
            "UPDATE devices SET config=json_set(config, '$.alias', ?) WHERE id=?",
            (name.strip(), device),
        ).rowcount:
            raise HTTPException(404, "Unknown device")
    queue.notify_waiting(forecast_only=True)


async def check_mappings(device: str, challenges: dict[Path, str]):
    report = await fleet.probe(device, "mapping", paths=list(challenges.values()))
    if report.error is not None:
        raise HTTPException(502, f"Worker could not create a mapping challenge: {report.error}")
    token = report.id.encode()
    while challenges:
        for path in list(challenges):
            if await asyncio.to_thread(verify_challenge, path, token):
                del challenges[path]
        if challenges:
            await asyncio.sleep(0.1)


@api.put("/devices/{device}")
async def configure(device: str, config: DeviceSettings):
    row = queue.db.execute("SELECT config FROM devices WHERE id=?", (device,)).fetchone()
    if not row:
        raise HTTPException(404, "Unknown device")
    saved = DeviceSettings.model_validate_json(row["config"])
    changed = [rule for rule in config.rules if rule not in saved.rules]
    if changed:
        online_worker(device)
        pending = {}
        deadline = monotonic() + 3
        try:
            pending = await asyncio.wait_for(
                asyncio.to_thread(mapping_challenges, changed, deadline), timeout=3
            )
            await asyncio.wait_for(
                check_mappings(device, pending), timeout=deadline - monotonic()
            )
        except (asyncio.TimeoutError, TimeoutError) as error:
            folder = next(iter(pending)).parent if pending else changed[0].find
            raise HTTPException(
                504,
                f"Could not verify {folder} within 3 seconds. Check both paths and the shared mount.",
            ) from error
        except OSError as error:
            raise HTTPException(
                400, f"Manager could not check or remove the challenge: {error}"
            ) from error
    with queue.db:
        if not queue.db.execute(
            """UPDATE devices SET config=?, paused=CASE WHEN paused=? THEN 0 ELSE paused END,
                   llm_skip=CASE WHEN ? THEN llm_skip END
               WHERE id=? AND config=?""",
            (
                config.model_dump_json(),
                SETUP_PENDING,
                saved.llm_busy == config.llm_busy,
                device,
                row["config"],
            ),
        ).rowcount:
            raise HTTPException(
                409, "Device settings changed during verification. Reopen settings."
            )
    queue.refresh()
    log.info("Saved settings for worker %s", device)


def online_worker(device: str):
    worker = next((d for d in queue.devices() if d["id"] == device), None)
    if not worker:
        raise HTTPException(404, "Unknown worker")
    if not worker["online"]:
        raise HTTPException(409, "Worker is offline")
    if device in fleet.stops:
        raise HTTPException(409, "Worker is stopping")
    return worker


@api.post("/devices/{device}/check")
async def check_tools(device: str):
    online_worker(device)
    try:
        report = await fleet.probe(device, "check")
    except asyncio.TimeoutError as error:
        raise HTTPException(504, "Worker did not return a tool check") from error
    if report.error or not report.presence:
        raise HTTPException(502, report.error or "Missing tool check result")
    with queue.db:
        queue.db.execute(
            "UPDATE device_auth SET presence=? WHERE device=?",
            (report.presence.model_dump_json(), device),
        )
    return report.presence


@api.get("/path/ls", tags=["Path"])
async def list_directory(
    response: Response,
    path: str = Query(max_length=4096),
    device: str = "manager",
    filter: str = "video",
) -> ApiPath:
    response.headers["Cache-Control"] = "no-store"
    path = absolute_directory(path)
    if device == "manager":
        return await asyncio.to_thread(manager_listing, path, filter)

    worker = online_worker(device)
    # Windows exposes its drives beneath the picker's virtual root.
    if "windows" in worker["inventory"]["os"].lower() and path != "/":
        path = path[1:]
        if path.endswith(":"):
            path += "/"
    try:
        listing = await fleet.probe(device, "ls", path=path)
    except asyncio.TimeoutError as error:
        raise HTTPException(504, "Worker did not return a directory listing") from error
    if listing.error:
        raise HTTPException(400, listing.error)
    return await asyncio.to_thread(sorted_listing, listing.dir, listing.file)


PathPurpose = Literal["input", "output", "multi-output", "model"]


def path_key(purpose: PathPurpose, device: str) -> str:
    if purpose == "model":
        online_worker(device)
    elif device != "manager":
        raise HTTPException(400, "Media paths belong to the manager")
    return f"path:{purpose}:{device}"


@api.get("/path/last", tags=["Path"])
async def last_directory(
    response: Response, purpose: PathPurpose, device: str = "manager"
) -> str | None:
    response.headers["Cache-Control"] = "no-store"
    key = path_key(purpose, device)
    row = queue.db.execute("SELECT value FROM settings WHERE name=?", (key,)).fetchone()
    return json.loads(row[0]) if row else None


@api.put("/path/last", tags=["Path"])
async def remember_directory(
    purpose: PathPurpose, device: str = "manager", path: str = Body(max_length=4096)
):
    key = path_key(purpose, device)
    path = absolute_directory(path)
    if device == "manager" and not await asyncio.to_thread(Path(path).is_dir):
        raise HTTPException(400, "Directory not found")
    with queue.db:
        queue.db.execute("REPLACE INTO settings VALUES (?,?)", (key, json.dumps(path)))


@api.post("/devices/{device}/confirm")
async def confirm(device: str):
    with queue.db:
        if not queue.db.execute(
            """UPDATE device_auth SET approved_until=?
               WHERE device=? AND requested=1 AND expires<=? AND approved_until<=?""",
            (int(time()) + 300, device, time(), time()),
        ).rowcount:
            raise HTTPException(409, "No expired worker is waiting for confirmation")


@api.post("/devices/{device}/pause")
async def pause(device: str, paused: bool, mode: Literal["instant", "drain"] = "drain"):
    if queue.closing:
        raise HTTPException(409, "Cancel safe close before changing pause state.")
    if device in queue.draining:
        raise HTTPException(409, "Worker is going offline after current work.")
    if queue.db.execute(
        "SELECT 1 FROM devices WHERE id=? AND paused=?", (device, SETUP_PENDING)
    ).fetchone():
        raise HTTPException(409, "Save initial worker settings before changing pause state.")
    instant = paused and mode == "instant"
    if instant and any(
        r["device"] == device and r["kind"] == "llm" and r["assignment"]
        for r in queue.rows("running")
    ):
        raise HTTPException(409, "Local translation cannot be suspended. Pause after current work.")
    queue.pause(device, 2 if instant else int(paused))
    log.info("Worker %s: %s", device, f"paused ({mode})" if paused else "resumed")
    if instant and any(d["id"] == device for d in queue.virtual_devices()):
        queue.disconnect(device)
    queue.refresh()


@api.post("/devices/{device}/pause-llm")
async def pause_llm(
    device: str, until: int | None = None, busy: Literal["resume", "restore"] | None = None
):
    if busy and until is not None:
        raise ValueError("Choose either a busy time action or a pause deadline")
    if until is not None and not time() < until <= 253402300799:
        raise ValueError("Choose a future time")
    worker = next((d for d in queue.devices() if d["id"] == device), None)
    if not worker:
        raise HTTPException(404, "Unknown physical device")
    if (until or busy) and not worker["inventory"]["plugins"]:
        raise HTTPException(409, "This device has no local LLM plugin.")
    if busy and not worker["llm_busy_date"]:
        raise HTTPException(409, "The device is outside its saved busy time.")
    with queue.db:
        if busy == "resume":
            # Resuming also lifts an overlapping one-time pause.
            queue.db.execute(
                "UPDATE devices SET llm_skip=?,llm_paused_until=NULL WHERE id=?",
                (worker["llm_busy_date"], device),
            )
        elif busy == "restore":
            queue.db.execute("UPDATE devices SET llm_skip=NULL WHERE id=?", (device,))
        else:
            queue.db.execute("UPDATE devices SET llm_paused_until=? WHERE id=?", (until, device))
    queue.notify_waiting(forecast_only=True)


@api.post("/devices/{device}/stop")
async def stop_worker(device: str, mode: Literal["instant", "drain"] = "instant"):
    if not online_worker(device)["can_stop"]:
        raise HTTPException(409, "This worker does not support remote shutdown")
    if mode == "drain":
        with queue.db:
            queue.db.execute("UPDATE devices SET deadline=NULL WHERE id=?", (device,))
            queue.suspend_jobs(device, False)
        queue.draining.add(device)
        queue.refresh()
        return
    try:
        stopped = await fleet.stop_worker(device)
    except asyncio.TimeoutError as error:
        raise HTTPException(504, "Worker did not confirm shutdown") from error
    if not stopped:
        raise HTTPException(409, "Worker connection changed before shutdown")
    with queue.db:
        queue.db.execute("UPDATE devices SET deadline=NULL WHERE id=?", (device,))


@api.post("/devices/{device}/offline")
async def offline(device: str, offline: bool, mode: Literal["instant", "drain"] = "instant"):
    with queue.db:
        if not queue.db.execute(
            "UPDATE virtual_devices SET offline=?,deadline=NULL WHERE id=?", (offline, device)
        ).rowcount:
            raise HTTPException(404, "Unknown virtual device")
    if offline and mode == "instant":
        queue.disconnect(device)
    queue.refresh()


@api.post("/devices/{device}/alarm")
async def alarm(device: str, deadline: int | None = None):
    if deadline is not None and not time() < deadline <= 253402300799:
        raise ValueError("Choose a future time")
    with queue.db:
        for table in ("devices", "virtual_devices"):
            if queue.db.execute(
                f"UPDATE {table} SET deadline=? WHERE id=?", (deadline, device)
            ).rowcount:
                break
        else:
            raise HTTPException(404, "Unknown device")
    queue.notify_waiting(forecast_only=True)


@api.delete("/devices/{device}")
async def revoke(device: str):
    if any(r["device"] == device for r in queue.rows("running")):
        raise HTTPException(409, "Cancel or finish this device’s tasks before deleting it.")
    if queue.db.execute(
        """SELECT 1 FROM (
               SELECT payload FROM waiting UNION ALL SELECT payload FROM jobs WHERE state='running'
           ) WHERE ? IN (json_extract(payload,'$.worker_id'),
                         json_extract(payload,'$.transcode_worker_id'),
                         json_extract(payload,'$.whisper_worker_id'),
                         json_extract(payload,'$.llm_worker_id'))""",
        (device,),
    ).fetchone():
        raise HTTPException(409, "Reassign or finish tasks pinned to this device first.")
    with queue.db:
        queue.db.execute("DELETE FROM devices WHERE id=?", (device,))
        queue.db.execute("DELETE FROM virtual_devices WHERE id=?", (device,))
        queue.db.execute("DELETE FROM settings WHERE name=?", (f"path:model:{device}",))
    queue.recheck.discard(device)
    queue.llm_batches.pop(device, None)
    queue.stoppable.pop(device, None)
    queue.draining.discard(device)
    queue.refresh()
    log.info("Removed worker %s", device)


def display_photo_folder(paths):
    folder = os.path.commonpath([path.parent for path in paths])
    return queue.system.display_path(folder, folder=True)


def waiting_group_ids(rows, running):
    media = set()
    translations = {row["uid"] for row in running if row["type"] == "whisper_llm"}
    for row in rows:
        groups = translations if row["type"] == "llm" else media
        groups.add(task_id(row))
    return media, translations - media


@api.get("/dashboard")
async def dashboard():
    waiting_rows = queue.db.execute("SELECT uid,parent_uid,type FROM waiting").fetchall()
    running_rows = queue.rows("running")
    media, translations = waiting_group_ids(waiting_rows, running_rows)
    history_counts = dict(
        queue.db.execute(
            """SELECT state, COUNT(DISTINCT COALESCE(parent_uid,uid))
               FROM jobs WHERE state IN ('completed','failed') GROUP BY state"""
        )
    )
    running = []
    for row in running_rows:
        task = json.loads(row["payload"])
        paths = sources(task)
        media_seconds = None
        if row["kind"] in ("video", "whisper"):
            media_seconds = (
                sum(item["duration"] for item in task["input"])
                - task["args"]["trim_start"]
                - task["args"]["trim_end"]
            )
        running.append(
            dict(
                **execution(row),
                uid=row["uid"],
                group_uid=row["parent_uid"] or row["uid"],
                type=row["type"],
                kind=row["kind"],
                error=json.loads(row["errors"]),
                media_seconds=media_seconds,
                metrics=queue.metrics.get(row["lease"], {}),
                progress=row["progress"],
                detail=row["detail"],
                elapsed=int((row["paused_at"] or time()) - row["started"]),
                phase=row["phase"],
                eta=remaining(row, time()),
                suspended=bool(row["paused_at"]),
                inputs=list(map(str, paths)),
                photo_folder=display_photo_folder(paths) if row["kind"] == "photo" else None,
                outputs=list(map(str, outputs(row["kind"], task))),
                args=task["args"],
            )
        )
    return dict(
        devices=[d for d in queue.all_devices() if d["online"]],
        running=running,
        waiting=len(waiting_rows),
        waiting_groups=len(media),
        waiting_llm=len(translations),
        completed=history_counts.get("completed", 0),
        failed=history_counts.get("failed", 0),
    )


def running_row(uid: int):
    row = queue.db.execute("SELECT * FROM jobs WHERE uid=? AND state='running'", (uid,)).fetchone()
    if not row:
        raise HTTPException(404, "Task is no longer running")
    return row


@api.get("/task/running")
async def running_details(uid: int):
    task = json.loads(running_row(uid)["payload"])
    task.pop("_delete_inputs", None)
    return task


@api.get("/task/running/dialogue")
async def running_dialogue(uid: int, response: Response):
    response.headers["Cache-Control"] = "no-store"
    row = running_row(uid)
    if row["kind"] != "llm":
        raise HTTPException(404, "Not a translation task")
    dialogue = queue.dialogues.get(row["lease"])
    if not dialogue:
        return None
    return dict(
        messages=dialogue["messages"],
        output="".join(dialogue["chunks"]),
        buffered=dialogue.get("buffered", False),
    )


@api.post("/task/running/cancel")
async def cancel(uid: int):
    row = running_row(uid)
    task = queue.background.get(row["lease"])
    queue.fail(row, "Cancelled", retry=False)
    if task:
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)


@api.get("/task/spawn")
async def spawn(path: Path):
    return await probe_task(path.resolve())


@api.get("/task/spawn/batch")
async def batch(path: Path, type: Literal["image", "video"]):
    return await probe_batch(path.resolve(), type)


@api.post("/task/spwan/multi")
async def multi(infos: list[VideoInfo]):
    return multivideo_args(infos)


@api.post("/task/submit")
async def submit(
    task: VideoTaskInfo | ImageTaskInfo,
    priority: bool = False,
    update: int | None = None,
    retry_uid: int | None = None,
):
    pool = queue.pool()
    for kind, field, label in (
        ("photo" if task.type == "photo" else "video", "transcode_worker_id", "transcode"),
        ("whisper", "whisper_worker_id", "Whisper"),
        ("llm", "llm_worker_id", "LLM"),
    ):
        pin = getattr(task, field, None)
        if pin is not None and (
            kind not in task.type or pin not in pool or kind not in pool[pin]["kinds"]
        ):
            raise ValueError(f"Choose a configured {label} worker for an enabled stage")
    # Preview retries use fictional paths and are never dispatched.
    preview_retry = queue.debug and retry_uid is not None
    if not task.input or (not preview_retry and not all(f.path.is_file() for f in task.input)):
        raise ValueError("Missing input files")
    for item in task.input:
        item.path = item.path.resolve()
    if len({item.path for item in task.input}) != len(task.input):
        raise ValueError("Each input may appear only once")
    task.output = task.output.resolve()
    if isinstance(task, ImageTaskInfo):
        for item in task.input:
            if not item.output_name.strip() or "/" in item.output_name or "\\" in item.output_name:
                raise ValueError("Expected a photo filename, not a path")
    elif "video" in task.type and task.output.suffix.lower() != ".mp4":
        raise ValueError("Expected an MP4 destination")
    payload = task.model_dump(mode="json")
    paths = outputs(stage(task.type), payload)
    if isinstance(task, VideoTaskInfo) and task.args.subtitle:
        if "video" in task.type:
            paths.append(task.output)
        if task.args.tran:
            paths.append(task.output.with_suffix(f".{task.args.tran}.srt"))
    if len(set(paths)) != len(paths) or set(paths).intersection(sources(payload)):
        raise ValueError("Output paths must be unique and different from the inputs")
    if not preview_retry and any(not p.parent.is_dir() for p in paths):
        raise ValueError("Output directory does not exist")
    if not preview_retry and not task.settings.overwrite and any(p.exists() for p in paths):
        raise ValueError("An output already exists and overwrite is disabled")
    return queue.submit(payload, priority, update, retry_uid=retry_uid)


@api.post("/task/submit/llm")
async def submit_llm(task: LLMTaskInfo, update: int | None = None, retry_uid: int | None = None):
    validate_llm_worker(task.worker_id, queue.translator)
    task.input, task.output = task.input.resolve(), task.output.resolve()
    preview_retry = queue.debug and retry_uid is not None
    if not preview_retry and (not task.input.is_file() or not task.output.parent.is_dir()):
        raise ValueError("Missing input file or output directory")
    if task.input == task.output or any(
        p.suffix.lower() != ".srt" for p in [task.input, task.output]
    ):
        raise ValueError("Select distinct SRT files")
    if task.args.original == task.args.destination:
        raise ValueError("Choose a different target language")
    if task.overwrite is None:
        task.overwrite = queue.transcode.overwrite
    if not preview_retry and not task.overwrite and task.output.exists():
        raise ValueError("Subtitle output already exists and overwrite is disabled")
    return queue.submit(task.model_dump(mode="json"), update=update, retry_uid=retry_uid)


def display_paths(task, *, completed=False):
    hide = queue.system.display_path
    kind = task["type"]
    if kind == "photo":
        folder = display_photo_folder(sources(task))
        output = str(Path(task["output"][0]["path"]).parent) if completed else task["output"]
        return dict(inputs=[folder], outputs=[hide(output, folder=True)])
    inputs = task["input"] if completed and kind == "whisper" else input_paths(task)
    if completed and kind == "video":
        paths = [task["output"]["path"]]
        paths.extend(
            task["subtitles"][key] for key in ("whisper", "llm") if key in task["subtitles"]
        )
    elif completed or kind == "llm":
        paths = [task["output"]]
    else:
        paths = [task["output"]] if "video" in kind else []
        for language in (task["args"]["subtitle"], task["args"]["tran"]):
            if language:
                paths.append(str(Path(task["output"]).with_suffix(f".{language}.srt")))
    return dict(inputs=[hide(path) for path in inputs], outputs=[hide(path) for path in paths])


def view(row):
    task = json.loads(row["payload"])
    task.pop("_delete_inputs", None)
    return dict(
        task,
        uid=row["uid"],
        group_uid=row["parent_uid"] or row["uid"],
        sort=row["sort"],
        retry=row["retry"],
        type=row["type"],
        eta=row["eta"],
        error=json.loads(row["errors"]),
        time=row["finished"] if "finished" in row.keys() else None,
        display=display_paths(task),
    )


def group_views(tasks):
    """Group only the stages in this list, retaining each stage's details and UID."""
    video_parents = set()
    if any(t["type"].startswith("whisper") and "finished_time" not in t for t in tasks):
        video_parents = {
            row[0]
            for row in queue.db.execute(
                """SELECT parent_uid FROM waiting_media WHERE parent_uid IS NOT NULL
                   UNION ALL SELECT parent_uid FROM jobs WHERE kind='video' AND parent_uid IS NOT NULL"""
            )
        }
    groups = {}
    for task in tasks:
        task["linked"] = task["group_uid"] != task["uid"] or task["uid"] in video_parents
        groups.setdefault(task["group_uid"], []).append(task)
    result = []
    for stages in groups.values():
        stages.sort(key=lambda t: (t["type"] == "llm", t["type"] != "video"))
        first, *related = stages
        result.append(dict(first, related=related))
    return result


def waiting_forecast(rows, running, grouped):
    pool = queue.pool()
    forecast = {}
    for row, device, plan, start, finish in placements(
        pool, rows, running, queue.rows("failed"), queue.llm_batches
    ):
        seconds = start + duration(plan)
        forecast[row["uid"]] = dict(
            device=device,
            worker_name=pool[device]["name"],
            planned_eta=stage_estimate(plan),
            estimated_finish=seconds if finish is not None else None,
        )
        if grouped and finish is None:
            forecast[row["uid"]]["earliest_finish"] = seconds
    return forecast


def waiting_items(llm, grouped, rows, running, forecast):
    unavailable = dict(device=None, worker_name=None, planned_eta=None, estimated_finish=None)
    if not grouped:
        return [
            view(row) | forecast.get(row["uid"], unavailable)
            for row in rows
            if (row["type"] == "llm") == llm
        ]
    media, translations = waiting_group_ids(rows, running)
    groups = translations if llm else media
    tasks = [
        view(row) | forecast.get(row["uid"], unavailable) for row in rows if task_id(row) in groups
    ]
    # A translation has no queue UID or estimate until the SRT is published.
    for row in running:
        if row["type"] != "whisper_llm" or row["uid"] not in groups:
            continue
        translation = translation_task(json.loads(row["payload"]))
        tasks.append(
            dict(
                **translation,
                **unavailable,
                pending=True,
                uid=row["uid"],
                group_uid=row["uid"],
                sort=None,
                eta=None,
                retry=0,
                error=[],
                display=display_paths(translation),
            )
        )
    return group_views(tasks)


def waiting_views(llm, grouped=False):
    rows = queue.rows("waiting")
    running = queue.rows("running")
    return waiting_items(llm, grouped, rows, running, waiting_forecast(rows, running, grouped))


@api.get("/task/waiting")
async def waiting(grouped: bool = False):
    return waiting_views(False, grouped)


@api.get("/task/waiting/llm")
async def translations(grouped: bool = False):
    return waiting_views(True, grouped)


@api.get("/task/waiting/stream")
async def waiting_stream(llm: bool = False):
    async def events():
        revision = None
        groups = {}
        timings = {}
        server = getattr(app.state, "server", None)
        changed = asyncio.Event()
        queue.waiting_watchers.add(changed)
        try:
            while not server or not server.should_exit:
                changed.clear()
                reset = revision is None
                running = queue.rows("running")
                upsert, remove = [], []
                if revision != queue.waiting_revision:
                    # Keep file metadata separate from the much more frequent ETA updates.
                    rows = queue.rows("waiting")
                    items = waiting_items(llm, True, rows, running, {})
                    current = {item["group_uid"]: item for item in items}
                    remove = list(groups.keys() - current.keys())
                    for index, (uid, item) in enumerate(current.items()):
                        if item != groups.get(uid):
                            upsert.append((index, item))
                            timings.pop(uid, None)
                    groups = current
                    revision = queue.waiting_revision
                # The scheduler shares lanes across queues, but only this page's
                # groups need forecasts. An empty queue needs no scheduling at all.
                forecast = waiting_forecast(rows, running, True) if groups else {}
                current_timings = {
                    uid: [forecast.get(part["uid"]) for part in (item, *item["related"])]
                    for uid, item in groups.items()
                }
                updates = {uid: t for uid, t in current_timings.items() if t != timings.get(uid)}
                timings = current_timings
                if reset or upsert or remove or updates:
                    delta = dict(reset=reset, upsert=upsert, remove=remove, forecasts=updates)
                    yield f"data: {json.dumps(delta, separators=(',', ':'))}\n\n"
                while not changed.is_set() and not (server and server.should_exit):
                    try:
                        await asyncio.wait_for(changed.wait(), timeout=15)
                    except asyncio.TimeoutError:
                        yield ": keep-alive\n\n"
        finally:
            queue.waiting_watchers.discard(changed)

    return StreamingResponse(
        events(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no"},
    )


@api.post("/task/waiting/sort")
async def reorder(data: ApiSort):
    if data.grouped:
        items = dict(
            queue.db.execute(
                """SELECT COALESCE(parent_uid,uid), MIN(sort) FROM waiting
                   GROUP BY COALESCE(parent_uid,uid) HAVING MAX(type!='llm')"""
            )
        )
    else:
        row = queue.db.execute("SELECT type FROM waiting WHERE uid=?", (data.uid,)).fetchone()
        if not row:
            raise HTTPException(409, "The queue has changed")
        table = waiting_table(row["type"])
        items = dict(queue.db.execute(f"SELECT uid,sort FROM {table}"))
    if any(uid is not None and uid not in items for uid in [data.uid, data.last, data.next]):
        raise HTTPException(409, "The queue has changed")
    order = (
        items.get(data.last, min(items.values()) - 1024)
        + items.get(data.next, max(items.values()) + 1024)
    ) / 2
    with queue.db:
        if data.grouped:
            for target in ("waiting_media", "waiting_llm"):
                queue.db.execute(
                    f"UPDATE {target} SET sort=?,priority=1 WHERE COALESCE(parent_uid,uid)=?",
                    (order, data.uid),
                )
            queue.db.execute("UPDATE waiting_media SET priority=1")
        else:
            queue.db.execute(f"UPDATE {table} SET sort=? WHERE uid=?", (order, data.uid))
            queue.db.execute(f"UPDATE {table} SET priority=1")
    queue.notify_waiting()


@api.post("/task/waiting/delete")
@api.post("/task/waiting/llm/delete")
async def remove_waiting(uid: list[int] = Query()):
    with queue.db:
        for stage_uid in uid:
            if not any(
                queue.db.execute(f"DELETE FROM {table} WHERE uid=?", (stage_uid,)).rowcount
                for table in ("waiting_media", "waiting_llm")
            ):
                raise HTTPException(409, "Task is no longer waiting")
    queue.notify_waiting()


def execution(row):
    return dict(
        device=row["device"],
        worker_name=row["worker_name"] or row["device"],
        dispatch_eta=row["dispatch_eta"],
        retry=row["retry"],
    )


@api.get("/task/failed")
async def failed(grouped: bool = False):
    tasks = [
        view(r) | execution(r) | dict(kind=r["kind"])
        for r in queue.db.execute(
            "SELECT * FROM jobs WHERE state='failed' ORDER BY finished DESC,sort,uid"
        )
    ]
    if not grouped:
        return tasks
    for task in tasks:
        if task["kind"] == "whisper":
            task["display"]["outputs"] = [
                queue.system.display_path(str(outputs("whisper", task)[0]))
            ]
    return group_views(tasks)


@api.post("/task/failed/retry")
async def retry_failed(uid: int):
    row = queue.db.execute(
        "SELECT payload FROM jobs WHERE uid=? AND state='failed'", (uid,)
    ).fetchone()
    if not row:
        raise HTTPException(409, "Task is no longer failed")
    task = json.loads(row["payload"])
    if queue.debug:
        # Preview jobs use fictional paths and are never dispatched.
        return queue.submit(task, retry_uid=uid)
    if task["type"] == "llm":
        return await submit_llm(LLMTaskInfo.model_validate(task), retry_uid=uid)
    model = ImageTaskInfo if task["type"] == "photo" else VideoTaskInfo
    return await submit(model.model_validate(task), retry_uid=uid)


@api.get("/task/completed")
async def completed(grouped: bool = False):
    rows = queue.db.execute(
        """SELECT uid,kind,result,parent_uid,device,worker_name,dispatch_eta,retry
           FROM jobs WHERE state='completed' ORDER BY finished DESC,uid DESC"""
    ).fetchall()
    subtitles = None if grouped else {}
    tasks = []
    for row in rows:
        task = (
            json.loads(row["result"])
            | execution(row)
            | dict(uid=row["uid"], group_uid=row["parent_uid"] or row["uid"])
        )
        if subtitles is not None:
            if row["kind"] == "whisper":
                subtitles.setdefault(row["uid"], {})["whisper"] = task["output"]
            elif row["kind"] == "llm" and row["parent_uid"] is not None:
                subtitles.setdefault(row["parent_uid"], {})["llm"] = task["output"]
        tasks.append(task)
    for task, row in zip(tasks, rows, strict=True):
        if row["kind"] == "video":
            task["subtitles"] = {} if subtitles is None else subtitles.get(row["parent_uid"], {})
        task["display"] = display_paths(task, completed=True)
    return group_views(tasks) if grouped else tasks


@api.post("/task/completed/delete")
async def remove_completed(uid: list[int] = Query()):
    with queue.db:
        queue.db.executemany(
            "DELETE FROM jobs WHERE uid=? AND state='completed'", [(i,) for i in uid]
        )
    queue.notify_waiting()


@api.post("/task/failed/delete")
async def remove_failed(uid: list[int] = Query()):
    with queue.db:
        queue.db.executemany("DELETE FROM jobs WHERE uid=? AND state='failed'", [(i,) for i in uid])
    queue.notify_waiting()


@api.post("/task/{state}/clear")
async def clear(state: Literal["completed", "failed"]):
    with queue.db:
        queue.db.execute("DELETE FROM jobs WHERE state=?", (state,))
    queue.notify_waiting()


app.include_router(api)
