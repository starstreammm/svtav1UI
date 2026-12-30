"""Online list scheduling. Replan unstarted jobs only, never migrate a lease."""

import hashlib
import json
from pathlib import Path
from time import time

from .translation import connection


def workers(devices, translator):
    pool = {}
    for device in devices:
        config = device["config"]
        inv = device.get("inventory", {})
        kinds = set()
        if inv.get("ffmpeg"):
            kinds.update(("video", "photo"))
        if inv.get("whisper") and config["asr_model"].strip():
            kinds.add("whisper")
        if device["virtual"] or (
            config["backend"] in inv["plugins"] and config["llm_model"].strip()
        ):
            kinds.add("llm")
        backend = config.get("whisper_device", "cpu")
        accelerated = backend != "cpu" and inv.get("whisper_" + backend, False)
        identity = (
            (config["base_url"], config["model"])
            if device["virtual"]
            else (config["backend"], config["llm_model"])
        )
        pool[device["id"]] = dict(
            id=device["id"],
            name=config["alias"] or inv["name"],
            config=config,
            local=not device["virtual"],
            kinds=kinds,
            accelerated=accelerated,
            auto=False,
            available=device["online"] and not device["paused"],
            deadline=device["deadline"],
            provider=fingerprint(identity),
            benchmark=60 / inv["benchmark_seconds"] if inv.get("benchmark_seconds") else 0,
        )
    provider = connection(translator)
    if translator.llm_type == "openai-api" and provider:
        pool["manager"] = dict(
            id="manager",
            name="Manager API",
            local=False,
            kinds={"llm"},
            accelerated=False,
            auto=False,
            model=provider[2],
            available=True,
            deadline=None,
            benchmark=0,
            provider=fingerprint((provider[0], provider[2])),
        )
    eligible = [key for key, worker in pool.items() if "llm" in worker["kinds"]]
    if eligible:
        default = translator.default_worker_id
        if default not in eligible:
            # Keep an existing manager API route when upgrading from type-based settings.
            default = "manager" if default is None and "manager" in pool else eligible[0]
        pool[default]["auto"] = True
    return pool


def fingerprint(identity):
    return hashlib.sha256(json.dumps(identity).encode()).hexdigest()


def estimates(task, pool, estimator, translator):
    kind = stage(task["type"])
    pin = task.get(
        {
            "video": "transcode_worker_id",
            "photo": "transcode_worker_id",
            "whisper": "whisper_worker_id",
            "llm": "worker_id",
        }[kind]
    )
    plans = {}
    for device, worker in pool.items():
        if kind not in worker["kinds"] or (pin and device != pin):
            continue
        if kind == "llm" and not pin and not worker["auto"]:
            continue
        phases = ("audio", "whisper") if kind == "whisper" else (kind,)
        plans[device] = {p: estimator.estimate(p, task, worker, translator) for p in phases}
    durations = [duration(p) for k, p in plans.items() if pool[k]["available"]]
    if not durations:
        durations = [duration(p) for p in plans.values()]
    eta = min(durations, default=0)
    return eta, json.dumps(plans)


def duration(plan):
    return sum(p["seconds"] for p in plan.values())


def stage_estimate(plan):
    # A known audio estimate alone cannot predict the end of recognition.
    if all(phase["seconds"] > 0 for phase in plan.values()):
        return duration(plan)
    return None


def stage(task_type):
    return "whisper" if task_type.startswith("whisper") else task_type


def pending_subtitles(rows):
    paths = set()
    for row in rows:
        if stage(row["type"]) == "whisper":
            task = json.loads(row["payload"])
            subtitle = Path(task["output"]).with_suffix(f".{task['args']['subtitle']}.srt")
            paths.add(str(subtitle))
    return paths


def remaining(row, now):
    if row["kind"] == "llm" and not row["assignment"]:
        return max(0, row["eta"] - (now - row["started"]))
    return row["eta"]


def placements(pool, waiting, running, failed, llm_batches):
    """LPT list scheduling with earliest-finish placement and two resource clocks."""
    now = time()
    # CPU is required for every entry stage. Exclusive jobs also need the ASR lane.
    cpu = {k: 0.0 for k, w in pool.items() if w["available"]}
    exclusive = cpu.copy()
    for row in running:
        device = row["device"]
        if device not in cpu or row["phase"] == "publishing":
            continue
        busy = remaining(row, now) or float("inf")
        if row["kind"] == "whisper" and row["phase"] in ("checking", "audio"):
            if not json.loads(row["estimate"])["whisper"]["seconds"]:
                busy = float("inf")
        exclusive[device] = max(exclusive[device], busy)
        if not (row["phase"] == "whisper" and row["parallel"]):
            cpu[device] = max(cpu[device], busy)

    blockers = pending_subtitles([*waiting, *running, *failed])
    # Explicit ordering wins. Start accelerated pipelines early to expose the CPU lane.
    accelerators = {k for k in cpu if pool[k]["accelerated"] and "whisper" in pool[k]["kinds"]}

    def rank(row):
        # Translation is always routed to one worker. A cold local model goes
        # last; once loaded, drain its ready queue before accepting more media.
        group = 1
        if row["type"] == "llm":
            device = next(iter(json.loads(row["estimates"])), None)
            if device in pool:
                group = 2 if pool[device]["local"] and device not in llm_batches else 0
        if row["priority"]:
            return group, 0, row["sort"]
        if accelerators and stage(row["type"]) == "whisper":
            return group, 1, -row["eta"]
        return group, 2, -row["eta"]

    # Look ahead one sibling without changing priority or reserving a future lease.
    # Taking the fastest encoder can otherwise strand recognition on that same CPU.
    by_uid = {row["uid"]: row for row in waiting}
    siblings = {}
    for video in waiting:
        if video["type"] != "video":
            continue
        whisper = by_uid.get(video["parent_uid"])
        if whisper and stage(whisper["type"]) == "whisper":
            siblings[whisper["uid"]] = video
            siblings[video["uid"]] = whisper

    for row in sorted(waiting, key=rank):
        kind = stage(row["type"])
        if kind == "llm" and json.loads(row["payload"])["input"] in blockers:
            continue
        sibling = siblings.pop(row["uid"], None)
        other_plans = {}
        if sibling:
            siblings.pop(sibling["uid"])
            other_plans = json.loads(sibling["estimates"])
            other_clock = cpu if sibling["type"] == "video" else exclusive
        candidates = []
        for device, plan in json.loads(row["estimates"]).items():
            if device not in cpu:
                continue
            worker = pool[device]
            start = cpu[device] if kind in ("video", "photo") else exclusive[device]
            cost = duration(plan)
            finish = start + cost
            deadline = worker["deadline"]
            if finish == float("inf") or (deadline and now + finish >= deadline):
                continue
            pair_finish = float("inf")
            for other, other_plan in other_plans.items():
                if other not in cpu:
                    continue
                other_start = other_clock[other]
                if other == device:
                    if stage_estimate(plan) is None:
                        continue
                    other_start = max(other_start, finish)
                other_finish = other_start + duration(other_plan)
                alarm = pool[other]["deadline"]
                if not alarm or now + other_finish < alarm:
                    pair_finish = min(pair_finish, max(finish, other_finish))
            # Prefer free accelerators, but don't hold up cold work behind a busy device.
            cpu_asr = kind == "whisper" and not worker["accelerated"]
            candidates.append(
                (
                    pair_finish,
                    start > 0 and kind == "whisper",
                    cpu_asr,
                    finish,
                    start,
                    deadline or float("inf"),
                    device,
                    plan,
                )
            )
        if not candidates:
            continue
        _, _, _, finish, start, _, device, plan = min(candidates)
        known = stage_estimate(plan) is not None
        yield row, device, plan, start, now + finish if known else None
        # Unknown work occupies the slot until a real heartbeat supplies progress.
        cpu[device] = finish if known else float("inf")
        exclusive[device] = max(exclusive[device], cpu[device])
