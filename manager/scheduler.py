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


def task_id(row):
    return row["parent_uid"] or row["uid"]


def placements(pool, waiting, running, failed, llm_batches):
    """Minimize queue finish first, then successive whole-task finishes."""
    now = time()
    # CPU is required for every entry stage. Exclusive jobs also need the ASR lane.
    cpu = {k: 0.0 for k, w in pool.items() if w["available"]}
    exclusive = cpu.copy()
    active = {}
    running_finish = now
    for row in running:
        device = row["device"]
        if row["phase"] == "publishing":
            continue
        task = task_id(row)
        if device not in cpu:
            active[task] = float("inf")
            continue
        busy = remaining(row, now) or float("inf")
        if row["kind"] == "whisper" and row["phase"] in ("checking", "audio"):
            if not json.loads(row["estimate"])["whisper"]["seconds"]:
                busy = float("inf")
        if busy < float("inf"):
            running_finish = max(running_finish, now + busy)
        active[task] = max(active.get(task, 0), now + busy)
        exclusive[device] = max(exclusive[device], busy)
        if not (row["phase"] == "whisper" and row["parallel"]):
            cpu[device] = max(cpu[device], busy)

    blockers = pending_subtitles([*waiting, *running, *failed])
    plans = {}
    ready = []
    task_cost = {}
    task_order = {}
    for row in waiting:
        kind = stage(row["type"])
        if kind == "llm" and json.loads(row["payload"])["input"] in blockers:
            continue
        clock = cpu if kind in ("video", "photo") else exclusive
        options = {
            device: plan
            for device, plan in json.loads(row["estimates"]).items()
            if device in clock
            and clock[device] < float("inf")
            and not (kind == "llm" and pool[device].get("llm_blocked"))
            and (
                not pool[device]["deadline"]
                or now + (clock[device] + duration(plan)) < pool[device]["deadline"]
            )
        }
        if not options:
            continue
        plans[row["uid"]] = options
        ready.append(row)
        task = task_id(row)
        task_cost[task] = max(task_cost.get(task, 0), min(map(duration, options.values())))
        task_order.setdefault(task, row["sort"])

    def rank(row, strategy):
        # Translation is always routed to one worker. A cold local model goes
        # last; once loaded, drain its ready queue before accepting more media.
        group = 1
        if row["type"] == "llm":
            device = next(iter(plans[row["uid"]]))
            group = 2 if pool[device]["local"] and device not in llm_batches else 0
        if row["priority"]:
            return group, 0, row["sort"]
        options = plans[row["uid"]]
        whisper = stage(row["type"]) == "whisper"
        accelerated = whisper and any(pool[d]["accelerated"] for d in options)
        if strategy == "longest":
            return group, 1, not accelerated, -row["eta"]
        if strategy == "scarce-longest":
            return group, 1, not accelerated, len(options), -row["eta"]
        task = task_id(row)
        if strategy == "scarce":
            return (
                group,
                1,
                not accelerated,
                len(options),
                task not in active,
                task_cost[task],
                task_order[task],
                not whisper,
            )
        finish = max(active.get(task, now), now + task_cost[task])
        return group, 1, finish, task_order[task], not whisper

    # Look ahead one sibling without changing priority or reserving a future lease.
    # Taking the fastest encoder can otherwise strand recognition on that same CPU.
    by_uid = {row["uid"]: row for row in ready}
    siblings = {}
    for video in ready:
        if video["type"] != "video":
            continue
        whisper = by_uid.get(video["parent_uid"])
        if whisper and stage(whisper["type"]) == "whisper":
            siblings[whisper["uid"]] = video
            siblings[video["uid"]] = whisper

    def score(schedule):
        finishes = active.copy()
        makespan = running_finish
        placed = set()
        for row, _, _, _, end in schedule:
            placed.add(row["uid"])
            task = task_id(row)
            finishes[task] = max(finishes.get(task, 0), end or float("inf"))
            if end is not None:
                makespan = max(makespan, end)
        for row in waiting:
            if row["uid"] not in placed:
                finishes[task_id(row)] = float("inf")
        # Don't win by dropping work at an alarm. Compare the first completed
        # submission, then the second, etc., only for equal queue end times.
        missing = len(ready) - len(schedule)
        return missing, makespan, sorted(finishes.values())

    def alternatives():
        seen = set()
        reservations = None
        for strategy in ("scarce", "scarce-longest", "longest", "shortest"):
            order = sorted(ready, key=lambda row: rank(row, strategy))
            key = tuple(row["uid"] for row in order)
            if key in seen:
                continue
            seen.add(key)
            schedule = list(
                plan_order(pool, order, plans, siblings.copy(), cpu.copy(), exclusive.copy(), now)
            )
            # An unknown phase locks its lane. Keep the scarce-first reservations
            # fixed rather than rewarding a plan for deferring unpriced work.
            unknown = {
                row["uid"]: (device, start)
                for row, device, _, start, end in schedule
                if end is None and row["type"] != "llm"
            }
            if reservations is None:
                reservations = unknown
            if unknown == reservations:
                yield schedule

    best = min(alternatives(), key=score)
    # Short jobs can often move forward on their assigned workers without
    # changing the load balance. Recheck clocks and alarms before accepting it.
    if len(best) == len(ready) > 1 and all(end is not None for *_, end in best):
        fixed = {row["uid"]: {device: plan} for row, device, plan, _, _ in best}
        order = sorted(ready, key=lambda row: rank(row, "shortest"))
        earlier = list(plan_order(pool, order, fixed, {}, cpu.copy(), exclusive.copy(), now))
        if score(earlier) < score(best):
            best = earlier
    yield from best


def plan_order(pool, order, plans, siblings, cpu, exclusive, now):
    """Place one candidate order on independent copies of the two resource clocks."""
    for row in order:
        kind = stage(row["type"])
        sibling = siblings.pop(row["uid"], None)
        other_plans = {}
        if sibling:
            siblings.pop(sibling["uid"])
            other_plans = plans[sibling["uid"]]
            other_clock = cpu if sibling["type"] == "video" else exclusive
        candidates = []
        for device, plan in plans[row["uid"]].items():
            worker = pool[device]
            start = cpu[device] if kind in ("video", "photo") else exclusive[device]
            cost = duration(plan)
            finish = start + cost
            deadline = worker["deadline"]
            if finish == float("inf") or (deadline and now + finish >= deadline):
                continue
            pair_finish = float("inf")
            for other, other_plan in other_plans.items():
                other_start = other_clock[other]
                if other == device:
                    if stage_estimate(plan) is None:
                        continue
                    other_start = max(other_start, finish)
                other_finish = other_start + duration(other_plan)
                alarm = pool[other]["deadline"]
                if not alarm or now + other_finish < alarm:
                    pair_finish = min(pair_finish, max(finish, other_finish))
            # Prefer a free accelerator for unmodeled ASR. With known timings,
            # waiting briefly for a faster CPU can still finish sooner.
            cpu_asr = kind == "whisper" and not worker["accelerated"]
            candidates.append(
                (
                    pair_finish,
                    start > 0 and kind == "whisper" and stage_estimate(plan) is None,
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
