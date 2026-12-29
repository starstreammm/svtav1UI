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
    plans = {}
    for device, worker in pool.items():
        if kind not in worker["kinds"]:
            continue
        if kind == "llm":
            pin = task.get("worker_id")
            if (pin and device != pin) or (not pin and not worker["auto"]):
                continue
        phases = ("audio", "whisper") if kind == "whisper" else (kind,)
        plans[device] = {p: estimator.estimate(p, task, worker, translator) for p in phases}
    durations = [duration(p) for k, p in plans.items() if pool[k]["available"]]
    if not durations:
        durations = [duration(p) for p in plans.values()]
    eta = min(durations, default=0)
    if kind == "whisper" and "video" in task["type"]:
        eta += estimates(dict(task, type="video"), pool, estimator, translator)[0]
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


def dependency_keys(task):
    return {("input", item["path"]) for item in task["input"]} | {
        ("output", str(Path(task["output"]).with_suffix("")))
    }


def dependencies(rows):
    keys = set()
    for row in rows:
        if stage(row["type"]) == "whisper":
            task = json.loads(row["payload"])
            keys.update(dependency_keys(task))
            subtitle = Path(task["output"]).with_suffix(f".{task['args']['subtitle']}.srt")
            keys.add(("subtitle", str(subtitle)))
    return keys


def remaining(row, now):
    if row["kind"] == "llm" and not row["assignment"]:
        return max(0, row["eta"] - (now - row["started"]))
    return row["eta"]


def placements(pool, waiting, running, failed):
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

    blockers = dependencies([*waiting, *running, *failed])
    # Explicit ordering wins. Start accelerated pipelines early to expose the CPU lane.
    accelerators = {k for k in cpu if pool[k]["accelerated"] and "whisper" in pool[k]["kinds"]}

    def rank(row):
        if row["priority"]:
            return 0, row["sort"]
        if accelerators and stage(row["type"]) == "whisper":
            return 1, -row["eta"]
        return 2, -row["eta"]

    for row in sorted(waiting, key=rank):
        kind = stage(row["type"])
        if kind == "video" and blockers.intersection(dependency_keys(json.loads(row["payload"]))):
            continue
        if kind == "llm" and ("subtitle", json.loads(row["payload"])["input"]) in blockers:
            continue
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
            # Prefer free accelerators, but don't hold up cold work behind a busy device.
            cpu_asr = kind == "whisper" and not worker["accelerated"]
            candidates.append(
                (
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
        _, _, finish, start, _, device, plan = min(candidates)
        known = stage_estimate(plan) is not None
        yield row, device, plan, start, now + finish if known else None
        # Unknown work occupies the slot until a real heartbeat supplies progress.
        cpu[device] = finish if known else float("inf")
        exclusive[device] = max(exclusive[device], cpu[device])
