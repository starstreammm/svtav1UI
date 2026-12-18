from fastapi import APIRouter
from pydantic import BaseModel
from datetime import datetime, timezone
from collections.abc import Callable

from models import *
from utils import fetch_ApiWaiting
from utils.database import Database as db
from utils.logger import LoggerBase as lg
from utils.eta import ETA
from utils.errors import task_files_available
from utils.health import health


class PlanTask(BaseModel):
    task: ApiWaiting
    duration: int  # estimated processing time in seconds
    value: int  # file size in bytes or estimated processing time in seconds


def task_ready(task: ApiWaiting) -> bool:
    return health.status.task_error(task) is None and task_files_available(task)


class PlanUtils:
    _sta = TaskSchedule(finish_time=datetime.now(timezone.utc))

    @classmethod
    async def get_next(cls, onPause: Callable) -> ApiWaiting | None:
        if cls._sta.on:
            tasks: list[PlanTask] = []
            for row in db.fetchall("SELECT * FROM waiting ORDER BY sort, uid;"):
                task = fetch_ApiWaiting(row)
                if not task_ready(task):
                    continue
                eta = ETA.get_eta(task.eta)
                if eta <= 0:
                    lg.debug(
                        f"Skipping scheduled task without a usable ETA: {task.uid}"
                    )
                    continue
                tasks.append(
                    PlanTask(
                        task=task,
                        duration=eta,
                        value=(
                            sum(t.size for t in task.input)
                            if cls._sta.weight == "size"
                            else eta
                        ),
                    )
                )

            remaining = (
                cls._sta.finish_time - datetime.now(timezone.utc)
            ).total_seconds()
            if remaining <= 0:
                lg.info("Scheduled finish time has passed, pausing processing.")
                cls._sta.on = False
                onPause()
                raise Exception("Deadline for scheduling has passed.")
            if not tasks:
                return None

            duration = int(remaining)
            # Sparse 0/1 knapsack: elapsed seconds -> (value, selected task bits).
            # Read only the previous layer so each task can be selected once.
            dp: dict[int, tuple[int, int]] = {0: (0, 0)}
            for i, task in enumerate(tasks):
                if task.duration > duration:
                    continue
                next_dp = dp.copy()
                for elapsed, (value, selected) in dp.items():
                    end = elapsed + task.duration
                    if end > duration:
                        continue
                    candidate = value + task.value
                    if end not in next_dp or candidate > next_dp[end][0]:
                        next_dp[end] = (candidate, selected | (1 << i))

                # A slower state with no greater value cannot improve the result.
                dp = {}
                best_value = -1
                for elapsed in sorted(next_dp):
                    state = next_dp[elapsed]
                    if state[0] > best_value:
                        dp[elapsed] = state
                        best_value = state[0]

            _, selected = max(dp.values(), key=lambda state: state[0])
            chosen = [task for i, task in enumerate(tasks) if selected & (1 << i)]

            if not chosen:
                duration += cls._sta.max_extend * 60
                rtn = None
                for t in tasks:
                    if t.duration <= duration:
                        if rtn is None or t.duration < rtn.duration:
                            rtn = t
                if rtn:
                    return cls._claim(rtn.task)
                else:
                    cls._sta.on = False
                    onPause()
                    raise Exception("No task can be scheduled within the time.")
            else:
                if cls._sta.sort == "longest":
                    return cls._claim(max(chosen, key=lambda x: x.duration).task)
                elif cls._sta.sort == "shortest":
                    return cls._claim(min(chosen, key=lambda x: x.duration).task)
                else:
                    return cls._claim(min(chosen, key=lambda x: x.task.sort).task)

        else:
            return await cls._fetch_first()

    @staticmethod
    async def _fetch_first() -> ApiWaiting | None:
        index = 0
        while True:
            row = db.fetchone(
                f"""
                        SELECT * FROM waiting 
                        ORDER BY sort
                        LIMIT 1 OFFSET ?;
                    """,
                index,
            )

            if not row:
                return None

            task = fetch_ApiWaiting(row)

            if not task_ready(task):
                index += 1
                continue

            return PlanUtils._claim(task)

    @staticmethod
    def _claim(task: ApiWaiting) -> ApiWaiting:
        db.execute("DELETE FROM waiting WHERE uid=?;", task.uid)
        lg.debug(f"Task fetched from waiting queue: {task.model_dump()}.")
        return task


plan_router = APIRouter(prefix="/plan", tags=["plan"])


@plan_router.post("/eta")
async def get_eta(
    data: VideoETAInfo | ImageETAInfo | VideoTaskInfo | ImageTaskInfo,
) -> int:
    if isinstance(data, VideoTaskInfo | ImageTaskInfo):
        eta_info = ETA.get_info(data)
    else:
        eta_info = data
    return ETA.get_eta(eta_info)


@plan_router.get("/status")
async def get_status() -> TaskSchedule:
    return PlanUtils._sta


@plan_router.post("/status")
async def update_status(data: TaskSchedule) -> None:
    if (data.finish_time < datetime.now(timezone.utc)) and data.on:
        raise ValueError("Finish time cannot be in the past when scheduling is on.")
    PlanUtils._sta = data
    lg.info(f"Plan status updated: {data.model_dump_json()}")
