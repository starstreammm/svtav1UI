"""SQLite mutations are serialized on the manager's single asyncio event loop."""

import asyncio
import hashlib
import json
import logging
import os
import secrets
from datetime import datetime, timedelta, timezone
from pathlib import Path
from threading import Event
from time import time

from . import scheduler, translation
from .eta import Estimator
from .storage import database, waiting_table
from .models import DeviceSettings, SystemSettings, TranscodeSettings, TranslatorSettings
from .probe import probe

OFFLINE = 12
# A distinct persisted pause mode until the operator saves the first configuration.
SETUP_PENDING = 3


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
        with path.open("rb") as stream:
            while chunk := stream.read(1024 * 1024):
                if stopped.is_set():
                    return
                digest.update(chunk)
        checksums.append(digest.hexdigest())
    return checksums


def outputs(kind, task):
    path = Path(task["output"])
    if kind == "photo":
        return [path / (item["output_name"] + ".avif") for item in task["input"]]
    if kind == "whisper":
        path = path.with_suffix(f".{task['args']['subtitle']}.srt")
    return [path]


def staging(lease, destinations):
    return [path.with_name(f".svt-{lease}-{i}{path.suffix}") for i, path in enumerate(destinations)]


class Queue:
    def __init__(self, *, debug=False):
        self.debug = debug
        self.db = database(debug=debug)
        self.estimator = Estimator(self.db)
        self.background = {}
        self.detached = set()
        self.checks = {}
        self.recheck = set()
        self.cleanup_pending = set()
        saved = dict(self.db.execute("SELECT * FROM settings"))
        self.system = SystemSettings.model_validate_json(saved.get("system", "{}"))
        self.transcode = TranscodeSettings.model_validate_json(saved.get("transcode", "{}"))
        self.translator = TranslatorSettings.model_validate_json(saved.get("translator", "{}"))
        with self.db:
            self.update_expiry(self.system)
        for row in self.rows("running"):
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
        if name == "translator":
            self.refresh()
        return value

    def rows(self, state):
        if state == "waiting":
            return self.db.execute("SELECT * FROM waiting ORDER BY sort,uid").fetchall()
        return self.db.execute(
            "SELECT * FROM jobs WHERE state=? ORDER BY sort,uid", (state,)
        ).fetchall()

    def devices(self):
        current = time()
        local_llm = {
            r[0]
            for r in self.db.execute("SELECT device FROM jobs WHERE state='running' AND kind='llm'")
        }
        return [
            dict(
                id=r["id"],
                virtual=False,
                config=DeviceSettings.model_validate_json(r["config"]).model_dump(),
                paused=bool(r["paused"]),
                setup_pending=r["paused"] == SETUP_PENDING,
                instant=r["paused"] == 2,
                local_llm=r["id"] in local_llm,
                background=r["id"] in self.detached,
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
            for r in self.db.execute(
                """SELECT * FROM devices JOIN device_auth ON device=id
                   WHERE inventory IS NOT NULL"""
            )
        ]

    def virtual_devices(self):
        return [
            dict(
                id=r["id"],
                virtual=True,
                online=not r["offline"],
                offline=bool(r["offline"]),
                deadline=r["deadline"],
                paused=bool(r["paused"]),
                config=dict(alias=r["alias"], base_url=r["base_url"], model=r["model"]),
            )
            for r in self.db.execute(
                "SELECT id,alias,base_url,model,paused,offline,deadline FROM virtual_devices"
            )
        ]

    def all_devices(self):
        return self.devices() + self.virtual_devices()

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
                    paused=False,
                    online=True,
                )
            )
        return workers

    def pool(self, devices=None, translator=None):
        if devices is None:
            devices = self.all_devices()
        pool = scheduler.workers(devices, translator or self.translator)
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
                eta, plans = scheduler.estimates(
                    json.loads(row["payload"]), pool, self.estimator, self.translator
                )
                self.db.execute(
                    f"UPDATE {waiting_table(row['type'])} SET eta=?,estimates=? WHERE uid=?",
                    (eta, plans, row["uid"]),
                )

    def submit(self, task, priority=False, update=None):
        with self.db:
            return self.enqueue(task, priority, update)

    def enqueue(self, task, priority=False, update=None, *, parent_uid=None):
        task_type = task["type"]
        table = waiting_table(task_type)
        if task_type == "llm":
            task["worker_id"] = task.get("worker_id") or self.translator.default_worker_id
            if not (self.debug and "input_bytes" in task):
                task["input_bytes"] = Path(task["input"]).stat().st_size
        eta, plans = scheduler.estimates(task, self.pool(), self.estimator, self.translator)
        payload = json.dumps(task)
        if priority:
            order = self.db.execute("SELECT COALESCE(MIN(sort),1024)-1024 FROM waiting").fetchone()[
                0
            ]
        elif update is None:
            order = self.db.execute("SELECT COALESCE(MAX(sort),0)+1024 FROM waiting").fetchone()[0]
        if update is not None:
            row = self.db.execute(f"SELECT * FROM {table} WHERE uid=?", (update,)).fetchone()
            if not row or (task_type == "photo") != (row["type"] == "photo"):
                raise ValueError("Task is no longer waiting or its type changed")
            if task_type != "photo" and sources(task) != sources(json.loads(row["payload"])):
                raise ValueError("Cannot change input files")
            self.db.execute(
                f"""UPDATE {table} SET type=?,payload=?,sort=?,priority=?,eta=?,estimates=? WHERE uid=?""",
                (
                    task_type,
                    payload,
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
            (uid, task_type, payload, order, priority, eta, plans, parent_uid),
        )
        return uid

    def claim(self, device):
        if self.debug:
            return None
        pool = self.pool()
        if device not in pool or not pool[device]["available"]:
            return None
        for row, assigned, plan, start, _ in scheduler.placements(
            pool, self.rows("waiting"), self.rows("running"), self.rows("failed")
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
        if "config" in worker and "base_url" not in worker["config"]:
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
        return self.db.execute("SELECT * FROM jobs WHERE lease=?", (lease,)).fetchone()

    def assignment(self, task, kind, lease, config):
        staged = staging(lease, outputs(kind, task))
        if kind == "llm":
            task["input"] = config.translate(task["input"])
        else:
            for item in task["input"]:
                item["path"] = config.translate(item["path"])
        task["output"] = config.translate(task["output"])
        task["targets"] = [config.translate(str(p)) for p in staged]
        task["kind"] = kind
        task["lease"] = lease
        task["config"] = config.model_dump(exclude={"rules", "mode"})
        task["translator"] = self.translator.model_dump(
            exclude={"llm_key", "llm_type", "default_worker_id"}
        )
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
        reply["job"] = assignment

    def heartbeat(self, device, beat):
        record = self.db.execute("SELECT * FROM devices WHERE id=?", (device,)).fetchone()
        if not record:
            raise PermissionError()
        if beat.background and not beat.offline:
            self.detached.add(device)
        else:
            self.detached.discard(device)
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
        if beat.inventory or not record["seen"] or beat.offline:
            self.refresh()
        if beat.offline or (record["seen"] and time() - record["seen"] >= OFFLINE):
            self.disconnect(device)
            return dict(
                cancel=[r.lease for r in beat.reports], recheck=False, job=None, suspend=False
            )
        running = {r["lease"]: r for r in self.rows("running") if r["device"] == device}
        cancel = []
        for report in beat.reports:
            row = running.get(report.lease)
            if not row or row["phase"] == "checking":
                cancel.append(report.lease)
            elif report.lease in self.background:
                continue
            elif report.state == "failed":
                self.fail(row, report.detail)
            elif report.phase not in json.loads(row["estimate"]) or (
                report.state == "done" and report.phase != row["kind"]
            ):
                self.fail(row, "Invalid worker phase")
                cancel.append(report.lease)
            elif report.state == "done":
                self.finalize(row, report=report)
            else:
                eta = self.estimator.remaining(row, report)
                with self.db:
                    self.db.execute(
                        "UPDATE jobs SET progress=?,detail=?,phase=?,eta=? WHERE lease=?",
                        (report.progress, report.detail, report.phase, eta, report.lease),
                    )
        reply = dict(
            cancel=cancel, recheck=device in self.recheck, job=None, suspend=record["paused"] == 2
        )
        if cancel:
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
        if record["paused"]:
            if missing:
                self.recover(missing)
            return reply
        if missing and beat.inventory:
            self.recover(missing)
            return reply
        row = missing or self.claim(device)
        if row and row["phase"] == "checking":
            self.check_inputs(row, beat, reply)
        elif row:
            reply["job"] = json.loads(row["assignment"])
        return reply

    def pause(self, device, mode):
        with self.db:
            if self.db.execute("UPDATE devices SET paused=? WHERE id=?", (mode, device)).rowcount:
                if mode == 2:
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
                return
            if not self.db.execute(
                "UPDATE virtual_devices SET paused=? WHERE id=?", (mode, device)
            ).rowcount:
                raise ValueError("Unknown worker")

    def disconnect(self, device):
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
        self.cleanup(row)

    def progress(self, lease, percent, detail):
        with self.db:
            self.db.execute(
                "UPDATE jobs SET progress=?,detail=? WHERE lease=? AND state='running'",
                (percent, detail, lease),
            )

    def fail(self, row, error, retry=True):
        task = json.loads(row["payload"])
        retry = retry and row["retry"] < task.get("settings", {}).get("retry", self.transcode.retry)
        errors = json.dumps(json.loads(row["errors"]) + [error])
        if retry:
            self.recover(row, errors)
            return
        with self.db:
            self.db.execute(
                """UPDATE jobs SET state='failed',errors=?,finished=?,lease=NULL,assignment=NULL
                   WHERE lease=? AND state='running'""",
                (errors, now().isoformat(), row["lease"]),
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
                logging.exception("Will retry removing staged output %s", path)
                self.cleanup_pending.add(path)

    def forget(self, row):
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
        settings = task["settings"] if "settings" in task else self.transcode.model_dump()
        try:
            if provider:
                path = Path(task["input"])
                try:
                    if not await asyncio.to_thread(path.is_file):
                        raise OSError(f"Not a regular file: {path}")
                    source = await asyncio.to_thread(path.read_text, encoding="utf-8-sig")
                except OSError as error:
                    self.fail(row, f"Manager cannot read input: {error}", retry=False)
                    return
                await translation.translate(
                    task,
                    source,
                    self.translator,
                    provider,
                    staged[0],
                    lambda p, d: self.progress(lease, p, d),
                )
            seconds = report.seconds if report else time() - row["started"]
            with self.db:
                self.db.execute(
                    """UPDATE jobs SET phase='publishing',progress=100,eta=0,
                                detail='Checking output' WHERE lease=?""",
                    (lease,),
                )
            info = []
            for temp, dest in zip(staged, destinations):
                if dest.exists() and not settings["overwrite"]:
                    raise FileExistsError(str(dest))
                if not temp.is_file() or temp.is_symlink() or not temp.stat().st_size:
                    raise ValueError(f"Missing or empty shared output: {temp}")
                if kind in ("video", "photo"):
                    metadata = await probe(temp)
                    if kind == "video" and metadata.codec != "av1":
                        raise ValueError("Worker returned a non-AV1 video")
                    info.append(metadata.model_dump(mode="json") | {"path": str(dest)})
            # A matching subtitle task can arrive while video encoding or probing is in flight.
            if kind == "video":
                keys = scheduler.dependency_keys(task)
                while keys.intersection(
                    scheduler.dependencies(
                        self.rows("waiting") + self.rows("running") + self.rows("failed")
                    )
                ):
                    self.progress(lease, 100, "Waiting for subtitles")
                    await asyncio.sleep(1)
            for temp, dest in zip(staged, destinations):
                if settings["overwrite"]:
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
                result.update(input=list(map(str, sources(task))), args=task["args"]["subtitle"])
            with self.db:
                self.db.execute(
                    "UPDATE jobs SET state='completed',assignment=NULL,result=?,finished=? WHERE lease=?",
                    (json.dumps(result), result["finished_time"], lease),
                )
                args = task["args"]
                if kind == "whisper" and "video" in row["type"]:
                    self.enqueue(
                        dict(
                            task,
                            type="video",
                            args=dict(args, subtitle=None, tran=None, tran_inmediate=False),
                        ),
                        True,
                        parent_uid=row["uid"],
                    )
                if kind == "whisper" and args["tran"]:
                    self.enqueue(
                        dict(
                            type="llm",
                            input=str(destinations[0]),
                            output=str(Path(task["output"]).with_suffix(f".{args['tran']}.srt")),
                            args=dict(original=args["subtitle"], destination=args["tran"]),
                        ),
                        args["tran_inmediate"],
                        parent_uid=row["uid"],
                    )
                plan = json.loads(row["estimate"])
                if kind == "whisper":
                    self.estimator.record(row["device"], plan["audio"], report.audio_seconds)
                if kind == "photo":
                    self.estimator.record(
                        row["device"], plan[kind], report.photo_seconds, photo_task=task
                    )
                else:
                    self.estimator.record(row["device"], plan[kind], seconds)
            self.forget(row)
        except asyncio.CancelledError:
            self.recover(row)
            raise
        except Exception as error:
            logging.exception("Job %s failed", row["uid"])
            self.fail(row, str(error))
            return
        if kind != "llm" and any(
            (p.get("family"), p.get("provider")) in self.estimator.models for p in plan.values()
        ):
            self.refresh()
        if kind in ("video", "photo") and settings["delete_source"]:
            for path in sources(task):
                if any(
                    path in sources(json.loads(other["payload"]))
                    for state in ("waiting", "running")
                    for other in self.rows(state)
                ):
                    continue
                try:
                    path.unlink()
                except OSError:
                    logging.exception("Could not delete source %s", path)

    async def maintain(self):
        while True:
            for path in self.cleanup_pending.copy():
                self.remove_staged(path)
            # The scheduler rejects new work past the deadline. Let every active lease finish.
            alarms = 0
            with self.db:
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
            for row in self.rows("running"):
                if row["assignment"] is not None:
                    record = self.db.execute(
                        "SELECT seen FROM devices WHERE id=?", (row["device"],)
                    ).fetchone()
                    if not record or time() - record["seen"] >= OFFLINE:
                        self.disconnect(row["device"])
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
