"""SQLite mutations are serialized on the manager's single asyncio event loop."""

import asyncio
import errno
import hashlib
import json
import os
import secrets
from datetime import datetime, timedelta, timezone
from pathlib import Path
from threading import Event
from time import monotonic, time

from . import scheduler, translation
from .eta import Estimator
from .logs import log, set_level
from .storage import database, waiting_table
from .models import DeviceSettings, SystemSettings, TranscodeSettings, TranslatorSettings
from .probe import probe

OFFLINE = 12
INPUT_CHECK_BYTES = 3 * 1024 * 1024
# A distinct persisted pause mode until the operator saves the first configuration.
SETUP_PENDING = 3


def model_key(config):
    return config["backend"], config["llm_model"]


def llm_status(config, record, current):
    until = record["llm_paused_until"]
    paused = until is not None and current < until
    busy_date = config.llm_busy.active_date(current) if config.llm_busy else None
    skipped = busy_date is not None and busy_date == record["llm_skip"]
    return dict(
        llm_paused_until=until if paused else None,
        llm_busy_date=busy_date,
        llm_busy_skipped=skipped,
        llm_load_blocked=paused or (busy_date is not None and not skipped),
    )


def now():
    return datetime.now(timezone.utc)


def input_paths(task):
    if isinstance(task["input"], str):
        return [task["input"]]
    return [item["path"] for item in task["input"]]


def sources(task):
    return [Path(path) for path in input_paths(task)]


def input_checksums(paths, stopped):
    checksums = []
    for path in paths:
        if not path.is_file():
            raise OSError(f"Not a regular file: {path}")
        digest = hashlib.sha256()
        remaining = INPUT_CHECK_BYTES
        with path.open("rb", buffering=0) as stream:
            while remaining:
                if stopped.is_set():
                    return
                chunk = stream.read(min(remaining, 1024 * 1024))
                if not chunk:
                    break
                digest.update(chunk)
                remaining -= len(chunk)
        checksums.append(digest.hexdigest())
    return checksums


def outputs(kind, task):
    path = Path(task["output"])
    if kind == "photo":
        return [path / (item["output_name"] + ".avif") for item in task["input"]]
    if kind == "whisper":
        path = path.with_suffix(f".{task['args']['subtitle']}.srt")
    return [path]


def translation_task(task):
    args = task["args"]
    return dict(
        type="llm",
        worker_id=task.get("llm_worker_id"),
        input=str(outputs("whisper", task)[0]),
        output=str(Path(task["output"]).with_suffix(f".{args['tran']}.srt")),
        args=dict(original=args["subtitle"], destination=args["tran"]),
    )


def staging(lease, destinations):
    # macOS SMB creates dotfiles with a persistent DOS hidden bit. Keep the media
    # suffix last for FFmpeg and whisper-cli, but never create a hidden target.
    return [
        path.with_name(f"svt-{lease}-{i}.part{path.suffix}") for i, path in enumerate(destinations)
    ]


class Queue:
    def __init__(self, *, debug=False):
        self.debug = debug
        self.waiting_watchers: set[asyncio.Event] = set()
        self.waiting_revision = 0
        self.stop_after: float | None = None
        self.db = database(debug=debug)
        self.background = {}
        self.metrics = {}
        self.dialogues = {}
        # None reserves a batch; only a loaded (backend, path) can bypass load limits.
        self.llm_batches = {}
        # Remotely stoppable workers, mapped to their current background flag.
        self.stoppable: dict[str, bool] = {}
        # A deferred stop belongs to this physical worker connection only.
        self.draining: set[str] = set()
        self.checks = {}
        self.recheck = set()
        self.cleanup_pending = set()
        saved = dict(
            self.db.execute(
                "SELECT name,value FROM settings WHERE name IN ('system','transcode','translator')"
            )
        )
        self.system = SystemSettings.model_validate_json(saved.get("system", "{}"))
        set_level(self.system.log_level)
        self.estimator = Estimator(self.db)
        self.transcode = TranscodeSettings.model_validate_json(saved.get("transcode", "{}"))
        self.translator = TranslatorSettings.model_validate_json(saved.get("translator", "{}"))
        with self.db:
            # Only a heartbeat in this manager session establishes availability.
            self.db.execute("UPDATE devices SET seen=0 WHERE seen!=0")
            self.update_expiry(self.system)
        for row in self.rows("running"):
            log.warning("Recovering interrupted job %s after restart", row["uid"])
            self.recover(row)
        self.refresh()

    def update_expiry(self, settings: SystemSettings):
        # A longer limit must not reactivate credentials that already expired.
        self.db.execute(
            "UPDATE device_auth SET expires=contact+? WHERE expires>?",
            (settings.expiry_seconds, time()),
        )

    def save(self, name, value):
        with self.db:
            self.db.execute(
                "REPLACE INTO settings VALUES (?,?)",
                (name, value.model_dump_json()),
            )
            if name == "system":
                self.update_expiry(value)
        setattr(self, name, value)
        if name == "system":
            set_level(value.log_level)
            self.notify_waiting()
            log.info("Saved system settings (log level %s)", value.log_level)
        else:
            log.info("Saved %s settings", name)
        if name == "translator":
            self.refresh()
        return value

    def notify_waiting(self, *, forecast_only=False):
        # Broadcast without queuing heartbeats for slow readers. Each reader compares
        # its last delivered state with the latest committed queue on the event loop.
        if not self.waiting_watchers:
            return
        if not forecast_only:
            self.waiting_revision += 1
        for changed in self.waiting_watchers:
            changed.set()

    def rows(self, state):
        if state == "waiting":
            return self.db.execute("SELECT * FROM waiting ORDER BY sort,uid").fetchall()
        return self.db.execute(
            "SELECT * FROM jobs WHERE state=? ORDER BY sort,uid", (state,)
        ).fetchall()

    @property
    def closing(self):
        return self.stop_after is not None

    @property
    def stopping_workers(self):
        return self.stop_after is not None and monotonic() >= self.stop_after

    def set_closing(self, closing: bool):
        if closing == self.closing:
            return
        # Override dispatch and suspension, not the saved pause modes or alarms.
        with self.db:
            for (device,) in self.db.execute("SELECT id FROM devices WHERE paused=2"):
                if device not in self.draining:
                    self.suspend_jobs(device, not closing)
        # Leave a brief opportunity to cancel even if the whole fleet is idle.
        self.stop_after = monotonic() + 3 if closing else None
        self.notify_waiting(forecast_only=True)
        log.info("Safe close %s", "requested" if closing else "cancelled")

    def devices(self):
        current = time()
        local_llm = {
            r[0]
            for r in self.db.execute("SELECT device FROM jobs WHERE state='running' AND kind='llm'")
        }

        def view(r):
            config = DeviceSettings.model_validate_json(r["config"])
            draining = r["id"] in self.draining
            return dict(
                id=r["id"],
                virtual=False,
                config=config.model_dump(),
                **llm_status(config, r, current),
                draining=draining,
                paused=self.closing or draining or bool(r["paused"]),
                setup_pending=r["paused"] == SETUP_PENDING,
                instant=not (self.closing or draining) and r["paused"] == 2,
                local_llm=r["id"] in local_llm,
                background=self.stoppable.get(r["id"], False),
                can_stop=r["id"] in self.stoppable,
                deadline=r["deadline"],
                online=current - r["seen"] < OFFLINE and r["expires"] > current,
                last_contact=r["contact"],
                expires=r["expires"],
                expired=r["expires"] <= current,
                confirmation_required=bool(r["requested"]) and r["approved_until"] <= current,
                presence=json.loads(r["presence"]) if r["presence"] else None,
                cpu=r["cpu"],
                memory=r["memory"],
                inventory=json.loads(r["inventory"]),
            )

        return [
            view(r) for r in self.db.execute("SELECT * FROM devices JOIN device_auth ON device=id")
        ]

    def virtual_devices(self):
        busy = self.busy_providers()

        def view(r):
            draining = bool(r["offline"]) and r["id"] in busy
            return dict(
                id=r["id"],
                virtual=True,
                online=r["id"] in busy or not (self.closing or r["offline"]),
                draining=draining,
                offline=bool(r["offline"]),
                deadline=r["deadline"],
                paused=self.closing or draining or bool(r["paused"]),
                config=dict(alias=r["alias"], base_url=r["base_url"], model=r["model"]),
            )

        return [
            view(r)
            for r in self.db.execute(
                "SELECT id,alias,base_url,model,paused,offline,deadline FROM virtual_devices"
            )
        ]

    def all_devices(self):
        return self.devices() + self.virtual_devices()

    def busy_providers(self):
        return {
            row[0]
            for row in self.db.execute(
                "SELECT device FROM jobs WHERE state='running' AND assignment IS NULL"
            )
        }

    def llm_workers(self, devices, pool):
        workers = []
        for device in devices:
            if "llm" not in pool[device["id"]]["kinds"]:
                continue
            config = device["config"]
            if device["virtual"]:
                model = config["model"]
            else:
                model = config["llm_model"].replace("\\", "/").split("/")[-1]
            workers.append(
                dict(
                    id=device["id"],
                    name=pool[device["id"]]["name"],
                    model=model,
                    virtual=device["virtual"],
                    paused=device["paused"],
                    online=device["online"],
                )
            )
        if "manager" in pool:
            workers.append(
                dict(
                    id="manager",
                    name=pool["manager"]["name"],
                    model=pool["manager"]["model"],
                    virtual=True,
                    paused=self.closing,
                    online=not self.closing or "manager" in self.busy_providers(),
                )
            )
        return workers

    def pool(self, devices=None, translator=None):
        if devices is None:
            devices = self.all_devices()
        pool = scheduler.workers(devices, translator or self.translator)
        if self.closing and "manager" in pool:
            pool["manager"]["available"] = False
        for device in devices:
            if not device["virtual"]:
                key = device["id"]
                cached = self.llm_batches.get(key) == model_key(device["config"])
                pool[key]["llm_blocked"] = device["llm_load_blocked"] and not cached
        for device in self.recheck.intersection(pool):
            pool[device]["available"] = False
        return pool

    def refresh(self):
        pool = self.pool()
        self.estimator.providers_changed(pool)
        with self.db:
            default = next((key for key, worker in pool.items() if worker["auto"]), None)
            if default != self.translator.default_worker_id:
                self.translator.default_worker_id = default
                self.db.execute(
                    "REPLACE INTO settings VALUES ('translator',?)",
                    (self.translator.model_dump_json(),),
                )
            for row in self.rows("waiting"):
                task = json.loads(row["payload"])
                eta, plans = scheduler.estimates(task, pool, self.estimator, self.translator)
                self.db.execute(
                    f"UPDATE {waiting_table(row['type'])} SET eta=?,estimates=? WHERE uid=?",
                    (eta, plans, row["uid"]),
                )
        self.notify_waiting()

    def submit(self, task, priority=False, update=None, *, retry_uid=None):
        with self.db:
            if retry_uid is not None:
                if update is not None:
                    raise ValueError("Cannot edit and retry at the same time")
                failed = self.db.execute(
                    "SELECT kind,payload FROM jobs WHERE uid=? AND state='failed'", (retry_uid,)
                ).fetchone()
                if (
                    not failed
                    or failed["kind"] != scheduler.stage(task["type"])
                    or task["type"].startswith("whisper_video")
                ):
                    raise ValueError("Failed stage no longer exists or its type changed")
                previous = json.loads(failed["payload"])
                if failed["kind"] != "photo" and sources(task) != sources(previous):
                    raise ValueError("Cannot change input files")
                if self.debug and failed["kind"] == "llm":
                    task["input_bytes"] = previous["input_bytes"]
                if failed["kind"] == "whisper" and "_delete_inputs" in previous:
                    task["_delete_inputs"] = previous["_delete_inputs"]
            if update is not None and task["type"] not in ("photo", "llm"):
                row = self.db.execute(
                    "SELECT type,parent_uid FROM waiting_media WHERE uid=?", (update,)
                ).fetchone()
                if row and row["parent_uid"] is not None and task["type"] != "video":
                    raise ValueError("Edit the linked video without adding another subtitle stage")
                if row and row["type"].startswith("whisper") and task["type"] == "video":
                    if self.db.execute(
                        """SELECT 1 FROM waiting_media WHERE parent_uid=?
                           UNION ALL SELECT 1 FROM jobs WHERE parent_uid=? AND kind='video'""",
                        (update, update),
                    ).fetchone():
                        raise ValueError("This task already has a video stage")
            uid = self.enqueue(task, priority, update)
            if retry_uid is not None:
                # Manual retries are new submissions, not new attempts in the old group.
                self.db.execute("DELETE FROM jobs WHERE uid=?", (retry_uid,))
        action = (
            "Retried" if retry_uid is not None else "Edited" if update is not None else "Queued"
        )
        log.info("%s %s job %s", action, task["type"], uid)
        self.notify_waiting()
        return uid

    def enqueue_pair(self, task, priority, update):
        """Queue both readers atomically. Only translation depends on the SRT."""
        recognition = dict(
            task,
            type="whisper_llm" if task["args"]["tran"] else "whisper",
            transcode_worker_id=None,
        )
        uid = self.enqueue(recognition, priority, update)
        video = dict(
            task,
            type="video",
            whisper_worker_id=None,
            llm_worker_id=None,
            args=dict(task["args"], subtitle=None, tran=None, tran_inmediate=False),
        )
        # Re-submitting a combined edit must not enqueue a duplicate MP4.
        sibling = None
        if update is not None:
            sibling = self.db.execute(
                "SELECT uid FROM waiting_media WHERE parent_uid=? AND type='video'", (uid,)
            ).fetchone()
            if self.db.execute(
                "SELECT 1 FROM jobs WHERE parent_uid=? AND kind='video'", (uid,)
            ).fetchone():
                raise ValueError("The linked video has already started. Edit only the subtitles.")
        if sibling:
            self.enqueue(video, priority, sibling["uid"])
        else:
            self.enqueue(video, parent_uid=uid)
        return uid

    def enqueue(self, task, priority=False, update=None, *, parent_uid=None):
        task_type = task["type"]
        if task_type.startswith("whisper_video"):
            return self.enqueue_pair(task, priority, update)
        table = waiting_table(task_type)
        if task_type == "llm":
            task["worker_id"] = task.get("worker_id") or self.translator.default_worker_id
            if not (self.debug and "input_bytes" in task):
                task["input_bytes"] = Path(task["input"]).stat().st_size
        eta, plans = scheduler.estimates(task, self.pool(), self.estimator, self.translator)
        if task_type == "video" and parent_uid is not None:
            # Insert immediately after recognition, including for priority jobs and edits.
            order, priority = self.db.execute(
                """SELECT (w.sort + COALESCE(
                       (SELECT MIN(sort) FROM waiting_media WHERE sort > w.sort), w.sort + 2048
                   )) / 2, w.priority FROM waiting_media w WHERE w.uid=?""",
                (parent_uid,),
            ).fetchone()
        elif priority:
            order = self.db.execute("SELECT COALESCE(MIN(sort),1024)-1024 FROM waiting").fetchone()[
                0
            ]
        elif update is None:
            order = self.db.execute("SELECT COALESCE(MAX(sort),0)+1024 FROM waiting").fetchone()[0]
        if update is not None:
            row = self.db.execute(f"SELECT * FROM {table} WHERE uid=?", (update,)).fetchone()
            if not row or (task_type == "photo") != (row["type"] == "photo"):
                raise ValueError("Task is no longer waiting or its type changed")
            previous = json.loads(row["payload"])
            if task_type != "photo" and sources(task) != sources(previous):
                raise ValueError("Cannot change input files")
            if task_type.startswith("whisper") and "_delete_inputs" in previous:
                task["_delete_inputs"] = previous["_delete_inputs"]
            self.db.execute(
                f"""UPDATE {table} SET type=?,payload=?,sort=?,priority=?,eta=?,estimates=? WHERE uid=?""",
                (
                    task_type,
                    json.dumps(task),
                    order if priority else row["sort"],
                    priority or row["priority"],
                    eta,
                    plans,
                    update,
                ),
            )
            return update
        self.db.execute("UPDATE sequence SET value=value+1")
        uid = self.db.execute("SELECT value FROM sequence").fetchone()[0]
        self.db.execute(
            f"""INSERT INTO {table}(uid,type,payload,sort,priority,eta,estimates,parent_uid)
                VALUES(?,?,?,?,?,?,?,?)""",
            (uid, task_type, json.dumps(task), order, priority, eta, plans, parent_uid),
        )
        log.debug("Job %s: queued %s, parent=%s, estimated %.1fs", uid, task_type, parent_uid, eta)
        return uid

    def claim(self, device):
        if self.debug or self.closing:
            return None
        pool = self.pool()
        if device not in pool or not pool[device]["available"]:
            return None
        for row, assigned, plan, start, _ in scheduler.placements(
            pool,
            self.rows("waiting"),
            self.rows("running"),
            self.rows("failed"),
            self.llm_batches,
        ):
            if assigned == device and not start:
                break
        else:
            return None
        kind = scheduler.stage(row["type"])
        lease = secrets.token_hex(16)
        worker = pool[device]
        table = waiting_table(row["type"])
        assignment = None
        if worker["local"]:
            config = DeviceSettings.model_validate(worker["config"])
            if not worker["accelerated"]:
                config.whisper_device = "cpu"
            assignment = self.assignment(json.loads(row["payload"]), kind, lease, config)
        with self.db:
            self.db.execute(
                f"""INSERT INTO jobs(uid,type,payload,sort,priority,retry,errors,kind,device,lease,
                                     parent_uid,started,parallel,phase,eta,estimate,detail,assignment,
                                     worker_name,dispatch_eta)
                    SELECT uid,type,payload,sort,priority,retry,errors,?,?,?,parent_uid,?,?,?,?,?,?,?,?,?
                    FROM {table} WHERE uid=?""",
                (
                    kind,
                    device,
                    lease,
                    time(),
                    worker["accelerated"],
                    "checking" if assignment else kind,
                    scheduler.duration(plan),
                    json.dumps(plan),
                    "Checking inputs" if assignment else "Starting",
                    json.dumps(assignment) if assignment else None,
                    worker["name"],
                    scheduler.stage_estimate(plan),
                    row["uid"],
                ),
            )
            self.db.execute(f"DELETE FROM {table} WHERE uid=?", (row["uid"],))
        self.notify_waiting()
        log.info(
            "Job %s: assigned %s to %s (attempt %s)",
            row["uid"],
            kind,
            device,
            row["retry"] + 1,
        )
        log.debug("Job %s: lease %s, estimated %.1fs", row["uid"], lease, scheduler.duration(plan))
        return self.db.execute("SELECT * FROM jobs WHERE lease=?", (lease,)).fetchone()

    def assignment(self, task, kind, lease, config):
        task.pop("_delete_inputs", None)
        staged = staging(lease, outputs(kind, task))
        if kind == "llm":
            task.pop("overwrite", None)
            task["input"] = config.translate(task["input"])
        else:
            for item in task["input"]:
                item["path"] = config.translate(item["path"])
        task["output"] = config.translate(task["output"])
        task["targets"] = [config.translate(str(p)) for p in staged]
        task["kind"] = kind
        task["lease"] = lease
        task["config"] = config.model_dump(exclude={"rules", "mode", "llm_busy"})
        task["translator"] = self.translator.model_dump(
            exclude={"llm_key", "llm_type", "default_worker_id"}
        )
        if kind == "llm":
            task["translator"]["retry"] = self.transcode.retry
            task["check_llm_load"] = True
        return task

    async def hash_inputs(self, row):
        stopped = Event()
        try:
            return await asyncio.to_thread(
                input_checksums, sources(json.loads(row["payload"])), stopped
            )
        except OSError as error:
            self.fail(row, f"Manager cannot read input: {error}", retry=False)
        finally:
            stopped.set()

    def check_inputs(self, row, beat, reply):
        """Reserve the lease but withhold the executable assignment until both reads agree."""
        lease = row["lease"]
        if "input_check" not in beat.model_fields_set:
            self.fail(row, "Update worker: input checks are not supported", retry=False)
            return
        remote = beat.input_check
        if remote and remote.lease != lease:
            remote = None
        if remote and remote.error:
            self.fail(row, f"Worker cannot read input: {remote.error}", retry=False)
            return
        if lease not in self.checks:
            log.debug("Job %s: requesting manager and worker input checksums", row["uid"])
            self.checks[lease] = asyncio.create_task(self.hash_inputs(row))
        local = self.checks[lease]
        assignment = json.loads(row["assignment"])
        paths = input_paths(assignment)
        if not remote or not local.done():
            reply["input_check"] = dict(lease=lease, paths=paths)
            return
        expected = local.result()
        if len(remote.sha256) != len(expected):
            self.fail(row, "Worker returned an incomplete input checksum list", retry=False)
            return
        for path, actual, wanted in zip(paths, remote.sha256, expected, strict=True):
            if actual != wanted:
                self.fail(row, f"Input checksum mismatch on worker: {path}", retry=False)
                return
        del self.checks[lease]
        phase = "audio" if row["kind"] == "whisper" else row["kind"]
        with self.db:
            self.db.execute(
                "UPDATE jobs SET phase=?,started=?,detail='Starting' WHERE lease=?",
                (phase, time(), lease),
            )
        log.debug("Job %s: %d inputs matched, dispatching %s", row["uid"], len(paths), phase)
        reply["job"] = assignment

    def heartbeat(self, device, beat):
        record = self.db.execute("SELECT * FROM devices WHERE id=?", (device,)).fetchone()
        if not record:
            raise PermissionError()
        if not beat.offline and (beat.can_stop or beat.background):
            self.stoppable[device] = beat.background
        else:
            self.stoppable.pop(device, None)
        with self.db:
            self.db.execute(
                "UPDATE devices SET seen=?,cpu=?,memory=?,inventory=COALESCE(?,inventory) WHERE id=?",
                (
                    0 if beat.offline else time(),
                    beat.cpu,
                    beat.memory,
                    beat.inventory.model_dump_json() if beat.inventory else None,
                    device,
                ),
            )
        if beat.inventory:
            self.recheck.discard(device)
            log.debug("Worker %s: updated inventory", device)
        if beat.offline:
            log.info("Worker %s disconnected", device)
        elif not record["seen"] or time() - record["seen"] >= OFFLINE:
            log.info("Worker %s connected", device)
        if beat.inventory or not record["seen"] or beat.offline:
            self.refresh()
        if beat.offline or (record["seen"] and time() - record["seen"] >= OFFLINE):
            self.disconnect(device)
            return dict(
                cancel=[r.lease for r in beat.reports], recheck=False, job=None, suspend=False
            )
        running = {r["lease"]: r for r in self.rows("running") if r["device"] == device}
        cancel = []
        load_for_ms = None
        for report in beat.reports:
            row = running.get(report.lease)
            if not row or row["phase"] == "checking":
                log.debug("Worker %s: cancelling stale %s report", device, report.phase)
                if report.phase == "llm":
                    self.llm_batches.pop(device, None)
                cancel.append(report.lease)
            elif report.lease in self.background:
                continue
            elif report.state == "failed":
                if row["kind"] == "llm":
                    self.llm_batches.pop(device, None)
                self.fail(row, report.detail)
                del running[report.lease]
            elif report.phase not in json.loads(row["estimate"]) or (
                report.state == "done" and report.phase != row["kind"]
            ):
                self.fail(row, "Invalid worker phase")
                del running[report.lease]
                cancel.append(report.lease)
            else:
                if (
                    report.state == "done"
                    or report.phase != row["phase"]
                    or report.progress != row["progress"]
                    or report.detail != row["detail"]
                ):
                    log.debug(
                        "Job %s: %s %.2f%% after %.1fs, %r, metrics=%s",
                        row["uid"],
                        report.phase,
                        report.progress,
                        report.seconds,
                        report.detail,
                        report.metrics,
                    )
                if row["kind"] == "llm" and report.request_load and report.state == "running":
                    # The child has parsed the input and found no matching cached handle.
                    self.llm_batches[device] = None
                    config = DeviceSettings.model_validate_json(record["config"])
                    current = time()
                    if llm_status(config, record, current)["llm_load_blocked"]:
                        log.debug("Job %s: deferring model load during busy window", row["uid"])
                        self.recover(row)
                        self.llm_batches.pop(device, None)
                        cancel.append(report.lease)
                        del running[report.lease]
                        continue
                    # Busy windows change only at a minute boundary. Never reuse a late grant.
                    load_for_ms = int((60 - current % 60) * 1000)
                    log.debug("Job %s: granted model load for %d ms", row["uid"], load_for_ms)
                if row["kind"] == "llm" and (report.dialogue or report.state == "done"):
                    assignment = json.loads(row["assignment"])
                    self.llm_batches[device] = model_key(assignment["config"])
                    if report.dialogue:
                        prompt = assignment["translator"]["prompt"]
                        self.dialogues[report.lease] = dict(
                            messages=[*prompt, dict(role="user", content=report.dialogue.prompt)],
                            chunks=[report.dialogue.output],
                        )
                if report.state == "done":
                    self.finalize(row, report=report)
                    continue
                eta = self.estimator.remaining(row, report)
                self.metrics[report.lease] = report.metrics
                with self.db:
                    self.db.execute(
                        "UPDATE jobs SET progress=?,detail=?,phase=?,eta=? WHERE lease=?",
                        (report.progress, report.detail, report.phase, eta, report.lease),
                    )
                if eta != row["eta"] or report.phase != row["phase"]:
                    self.notify_waiting(forecast_only=True)
        # Publication can outlive inference. Don't keep an idle model alive for
        # a publishing lease, a cancelled lease or another worker's translations.
        if device in self.llm_batches and not any(
            row["kind"] == "llm" and lease not in self.background for lease, row in running.items()
        ):
            if not self.db.execute(
                "SELECT 1 FROM waiting_llm, json_each(waiting_llm.estimates) WHERE key=? LIMIT 1",
                (device,),
            ).fetchone():
                self.llm_batches.pop(device, None)
        draining = device in self.draining
        reply = dict(
            cancel=cancel,
            recheck=device in self.recheck,
            job=None,
            suspend=not (self.closing or draining) and record["paused"] == 2,
            keep_llm=device in self.llm_batches,
            load_for_ms=load_for_ms,
        )
        if cancel:
            return reply
        if (self.stopping_workers or draining) and not running and device in self.stoppable:
            reply["stop"] = True
            return reply
        known = {report.lease for report in beat.reports}
        missing = next(
            (
                r
                for lease, r in running.items()
                if lease not in known and lease not in self.background
            ),
            None,
        )
        defer = False
        if missing and missing["kind"] == "llm":
            config = DeviceSettings.model_validate_json(record["config"])
            assigned = json.loads(missing["assignment"])["config"]
            cached = self.llm_batches.get(device) == model_key(assigned)
            defer = not cached and llm_status(config, record, time())["llm_load_blocked"]
        if self.closing or draining or record["paused"] or (missing and beat.inventory) or defer:
            if missing:
                self.recover(missing)
            self.llm_batches.pop(device, None)
            reply["keep_llm"] = False
            return reply
        row = missing or self.claim(device)
        if row and row["kind"] == "llm":
            self.llm_batches.setdefault(device, None)
        elif row or not any(r["kind"] == "llm" for r in running.values()):
            self.llm_batches.pop(device, None)
        reply["keep_llm"] = device in self.llm_batches
        if row and row["phase"] == "checking":
            self.check_inputs(row, beat, reply)
        elif row:
            log.debug("Job %s: resending assignment to %s", row["uid"], device)
            reply["job"] = json.loads(row["assignment"])
        return reply

    def suspend_jobs(self, device, suspend):
        if suspend:
            self.db.execute(
                """UPDATE jobs SET paused_at=COALESCE(paused_at,?)
                   WHERE state='running' AND device=? AND kind!='llm'""",
                (time(), device),
            )
        else:
            self.db.execute(
                """UPDATE jobs SET started=started+?-paused_at, paused_at=NULL
                   WHERE state='running' AND device=? AND paused_at IS NOT NULL""",
                (time(), device),
            )

    def pause(self, device, mode):
        with self.db:
            if self.db.execute("UPDATE devices SET paused=? WHERE id=?", (mode, device)).rowcount:
                self.suspend_jobs(device, mode == 2)
                return
            if not self.db.execute(
                "UPDATE virtual_devices SET paused=? WHERE id=?", (mode, device)
            ).rowcount:
                raise ValueError("Unknown worker")

    def disconnect(self, device):
        self.draining.discard(device)
        self.llm_batches.pop(device, None)
        for row in self.rows("running"):
            if row["device"] == device:
                task = self.background.get(row["lease"])
                if task:
                    task.cancel()
                self.recover(row)

    def recover(self, row, errors=None):
        task = json.loads(row["payload"])
        eta, plans = scheduler.estimates(task, self.pool(), self.estimator, self.translator)
        with self.db:
            if not self.db.execute(
                "DELETE FROM jobs WHERE lease=? AND state='running'", (row["lease"],)
            ).rowcount:
                return
            self.db.execute(
                f"INSERT INTO {waiting_table(row['type'])} VALUES(?,?,?,?,?,?,?,?,?,?)",
                (
                    row["uid"],
                    row["type"],
                    row["payload"],
                    row["sort"],
                    row["priority"],
                    row["retry"] + int(errors is not None),
                    errors or row["errors"],
                    eta,
                    plans,
                    row["parent_uid"],
                ),
            )
        log.info("Job %s: returned to waiting from %s", row["uid"], row["device"])
        self.cleanup(row)

    def progress(self, row, percent, detail):
        log.debug("Job %s: translation %.2f%%, %s", row["uid"], percent, detail)
        with self.db:
            self.db.execute(
                "UPDATE jobs SET progress=?,detail=? WHERE lease=? AND state='running'",
                (percent, detail, row["lease"]),
            )
        self.notify_waiting(forecast_only=True)

    def fail(self, row, error, retry=True):
        errors = json.dumps(json.loads(row["errors"]) + [str(error)])
        trace = error if isinstance(error, Exception) else None
        # Translation spends its retry budget on individual missing cues, never the job.
        if retry and row["kind"] != "llm":
            if row["retry"] < json.loads(row["payload"])["settings"]["retry"]:
                log.warning(
                    "Job %s on %s: %s failed, retrying (retry %s): %r",
                    row["uid"],
                    row["device"],
                    row["phase"],
                    row["retry"] + 1,
                    error,
                    exc_info=trace,
                )
                self.recover(row, errors)
                return
        with self.db:
            self.db.execute(
                """UPDATE jobs SET state='failed',errors=?,finished=?,lease=NULL,assignment=NULL
                   WHERE lease=? AND state='running'""",
                (errors, now().isoformat(), row["lease"]),
            )
        if error == "Cancelled":
            log.info("Job %s cancelled", row["uid"])
        else:
            log.error(
                "Job %s on %s: %s failed: %r",
                row["uid"],
                row["device"],
                row["phase"],
                error,
                exc_info=trace,
            )
        self.cleanup(row)

    def cleanup(self, row):
        self.forget(row)
        if self.debug:
            return
        if row["phase"] == "checking":
            check = self.checks.pop(row["lease"], None)
            if check and check is not asyncio.current_task():
                check.cancel()
            return
        task = json.loads(row["payload"])
        for path in staging(row["lease"], outputs(row["kind"], task)):
            self.remove_staged(path)

    def remove_staged(self, path):
        try:
            path.unlink(missing_ok=True)
            self.cleanup_pending.discard(path)
        except OSError:
            if path not in self.cleanup_pending:
                log.warning("Will retry removing staged output %s", path, exc_info=True)
                self.cleanup_pending.add(path)

    def forget(self, row):
        self.notify_waiting()
        self.metrics.pop(row["lease"], None)
        self.dialogues.pop(row["lease"], None)
        for phase in json.loads(row["estimate"]):
            self.estimator.live.pop((row["lease"], phase), None)

    def finalize(self, row, provider=None, report=None):
        lease = row["lease"]
        task = asyncio.create_task(self.finish(row, provider, report))
        self.background[lease] = task
        task.add_done_callback(lambda _: self.background.pop(lease, None))

    async def finish(self, row, provider, report):
        task, kind, lease = json.loads(row["payload"]), row["kind"], row["lease"]
        destinations = outputs(kind, task)
        staged = staging(lease, destinations)
        overwrite = (
            task.get("overwrite", self.transcode.overwrite)
            if kind == "llm"
            else task["settings"]["overwrite"]
        )
        try:
            if provider:
                log.debug("Job %s: reading subtitles for provider translation", row["uid"])
                path = Path(task["input"])
                try:
                    if not await asyncio.to_thread(path.is_file):
                        raise OSError(f"Not a regular file: {path}")
                    source = await asyncio.to_thread(path.read_text, encoding="utf-8-sig")
                except OSError as error:
                    self.fail(row, f"Manager cannot read input: {error}", retry=False)
                    return
                dialogue = self.dialogues[lease] = {}
                try:
                    await translation.translate(
                        row["uid"],
                        task,
                        source,
                        self.translator,
                        self.transcode.retry,
                        provider,
                        staged[0],
                        lambda p, d: self.progress(row, p, d),
                        dialogue,
                    )
                except Exception as error:
                    # Never store or log provider URLs or authorization headers.
                    self.fail(row, translation.failure_reason(error))
                    return
            seconds = report.seconds if report else time() - row["started"]
            with self.db:
                self.db.execute(
                    """UPDATE jobs SET phase='publishing',progress=100,eta=0,
                                detail='Checking output' WHERE lease=?""",
                    (lease,),
                )
            self.notify_waiting(forecast_only=True)
            info = []
            for index, (temp, dest) in enumerate(zip(staged, destinations), 1):
                log.debug("Job %s: validating output %d/%d", row["uid"], index, len(staged))
                if not overwrite and dest.exists():
                    raise FileExistsError(str(dest))
                if not temp.is_file() or temp.is_symlink() or not temp.stat().st_size:
                    raise ValueError(f"Missing or empty shared output: {temp}")
                if kind in ("video", "photo"):
                    metadata = await probe(temp)
                    if kind == "video" and metadata.codec != "av1":
                        raise ValueError("Worker returned a non-AV1 video")
                    info.append(metadata.model_dump(mode="json") | {"path": str(dest)})
            for index, (temp, dest) in enumerate(zip(staged, destinations), 1):
                log.debug("Job %s: publishing output %d/%d", row["uid"], index, len(staged))
                if overwrite:
                    os.replace(temp, dest)
                else:
                    # SMB shares need not support hard links. Reserve the destination
                    # exclusively before the same-directory rename.
                    dest.touch(exist_ok=False)
                    try:
                        os.replace(temp, dest)
                    except OSError:
                        dest.unlink(missing_ok=True)
                        raise
            result = dict(
                type=kind,
                input=task["input"],
                args=task["args"],
                output=str(destinations[0]),
                total_consumed=str(timedelta(seconds=round(time() - row["started"]))),
                finished_time=now().isoformat(),
            )
            if kind == "photo":
                result["output"] = info
            elif kind == "video":
                result["output"] = info[0]
            elif kind == "whisper":
                result.update(input=input_paths(task), args=task["args"]["subtitle"])
            with self.db:
                self.db.execute(
                    "UPDATE jobs SET state='completed',assignment=NULL,result=?,finished=? WHERE lease=?",
                    (json.dumps(result), result["finished_time"], lease),
                )
                args = task["args"]
                if kind == "whisper" and args["tran"]:
                    child = self.enqueue(
                        translation_task(task),
                        args["tran_inmediate"],
                        parent_uid=row["uid"],
                    )
                    log.info("Job %s: queued translation job %s", row["uid"], child)
                plan = json.loads(row["estimate"])
                if kind == "whisper":
                    self.estimator.record(row["device"], plan["audio"], report.audio_seconds)
                if kind == "photo":
                    self.estimator.record(
                        row["device"], plan[kind], report.photo_seconds, photo_task=task
                    )
                else:
                    self.estimator.record(row["device"], plan[kind], seconds)
                # A video can hand off cleanup after the final heartbeat but
                # before this publication coroutine gets to run.
                if kind == "whisper":
                    task = json.loads(
                        self.db.execute(
                            "SELECT payload FROM jobs WHERE uid=?", (row["uid"],)
                        ).fetchone()[0]
                    )
                deletions = self.source_cleanup(kind, task)
            self.forget(row)
            log.info(
                "Job %s: published %d outputs in %s",
                row["uid"],
                len(staged),
                result["total_consumed"],
            )
        except asyncio.CancelledError:
            self.recover(row)
            raise
        except Exception as error:
            self.fail(row, error)
            return
        if kind != "llm" and any(
            (p.get("family"), p.get("provider")) in self.estimator.models for p in plan.values()
        ):
            self.refresh()
        parents = set()
        for path in deletions:
            try:
                path.unlink()
                parents.add(path.parent)
                log.debug("Job %s: deleted source %s", row["uid"], path)
            except OSError:
                log.exception("Could not delete source %s", path)
        # Check outer folders first so nested inputs cannot cause cascading removal.
        for parent in sorted(parents, key=lambda folder: len(folder.parts)):
            try:
                await asyncio.to_thread(parent.rmdir)
                log.debug("Job %s: removed empty source folder %s", row["uid"], parent)
            except OSError as error:
                if error.errno not in (errno.ENOTEMPTY, errno.EEXIST, errno.ENOENT):
                    log.exception("Could not remove source folder %s", parent)

    def source_cleanup(self, kind, task):
        """Pass a successful encode's deletion request to any remaining Whisper readers."""
        if kind in ("video", "photo") and task["settings"]["delete_source"]:
            requested = set(input_paths(task))
        elif kind == "whisper":
            requested = set(task.get("_delete_inputs", ())).intersection(input_paths(task))
        else:
            return []
        if not requested:
            return []
        ready = requested.copy()
        for state in ("waiting", "running", "failed"):
            for row in self.rows(state):
                whisper = scheduler.stage(row["type"]) == "whisper"
                if state == "failed" and not whisper:
                    continue
                reader = json.loads(row["payload"])
                shared = requested.intersection(input_paths(reader))
                if not shared:
                    continue
                ready.difference_update(shared)
                if whisper and state != "failed":
                    # Persist the handoff with the lease/queue transition, not in user history.
                    shared.update(reader.get("_delete_inputs", ()))
                    reader["_delete_inputs"] = sorted(shared)
                    table = "waiting_media" if state == "waiting" else "jobs"
                    self.db.execute(
                        f"UPDATE {table} SET payload=? WHERE uid=?",
                        (json.dumps(reader), row["uid"]),
                    )
        return [Path(path) for path in ready]

    async def maintain(self):
        availability = None
        while True:
            for path in self.cleanup_pending.copy():
                self.remove_staged(path)
            # The scheduler rejects new work past the deadline. Let every active lease finish.
            alarms = 0
            with self.db:
                self.db.execute(
                    "UPDATE devices SET llm_paused_until=NULL WHERE llm_paused_until<=?",
                    (time(),),
                )
                for table in ("devices", "virtual_devices"):
                    alarms += self.db.execute(
                        f"""UPDATE {table}
                            SET paused=CASE WHEN paused=0 THEN 1 ELSE paused END, deadline=NULL
                            WHERE deadline<=? AND (paused!=0 OR NOT EXISTS (
                                SELECT 1 FROM jobs WHERE device={table}.id AND state='running'
                            ))""",
                        (time(),),
                    ).rowcount
            if alarms:
                self.refresh()
            # Contact timeouts and local model windows can change without a report.
            if self.waiting_watchers:
                current = {d["id"]: (d["online"], d["llm_load_blocked"]) for d in self.devices()}
                if current != availability:
                    self.notify_waiting(forecast_only=True)
                availability = current
            for row in self.rows("running"):
                if row["assignment"] is not None:
                    record = self.db.execute(
                        "SELECT seen FROM devices WHERE id=?", (row["device"],)
                    ).fetchone()
                    if not record or time() - record["seen"] >= OFFLINE:
                        log.warning(
                            "Lost contact with worker %s during job %s",
                            row["device"],
                            row["uid"],
                        )
                        self.disconnect(row["device"])
            if (
                self.stopping_workers
                and not self.background
                and not self.checks
                and not self.rows("running")
                and not any(d["online"] for d in self.devices())
            ):
                return
            provider = translation.connection(self.translator)
            if self.translator.llm_type == "openai-api" and provider:
                row = self.claim("manager")
                if row:
                    self.finalize(row, provider)
            for device in self.db.execute("SELECT * FROM virtual_devices WHERE paused=0"):
                row = self.claim(device["id"])
                if row:
                    self.finalize(row, (device["base_url"], device["api_key"], device["model"]))
            await asyncio.sleep(1)
