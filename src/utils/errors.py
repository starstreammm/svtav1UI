"""Shared task error policy for workers and queue dispatch."""

import json
from datetime import datetime, timezone

from models import ApiWaiting, ImageTaskInfo

from utils import insert_waiting
from utils.database import Database as db
from utils.logger import LoggerBase as lg


def task_files_available(task: ApiWaiting) -> bool:
    output_dir = task.output if isinstance(task, ImageTaskInfo) else task.output.parent
    return output_dir.is_dir() and all(file.path.is_file() for file in task.input)


def is_missing_file(error: Exception) -> bool:
    # Subprocesses report missing files through stderr, not Python exceptions.
    return isinstance(error, FileNotFoundError) or any(
        message in str(error).lower()
        for message in (
            "no such file or directory",
            "file not exist",
            "the system cannot find the file",
            "the system cannot find the path",
        )
    )


def save_task_error(
    task: ApiWaiting,
    error: Exception | None = None,
    *,
    preserve_uid: bool = True,
    ffmpeg_commands: list[str] | None = None,
) -> None:
    """Persist interrupted work, retry an error, or record an exhausted task.

    A missing file or shutdown does not spend a retry. ``retry`` counts retries
    already scheduled, so a limit of zero still permits the initial attempt.
    """
    if error is not None:
        lg.error(f"Task {task.uid}: {error}")
        task.error.append(str(error))
        if ffmpeg_commands:
            task.ffmpeg_commands = "\n".join(ffmpeg_commands)

    if error is None or is_missing_file(error) or not task_files_available(task):
        task.settings.overwrite = True
        insert_waiting(task, validate_inputs=False, preserve_uid=preserve_uid)
    elif task.retry < task.settings.retry:
        task.retry += 1
        insert_waiting(task, validate_inputs=False, preserve_uid=preserve_uid)
    else:
        db.execute(
            """
            INSERT INTO failed (input, output, args, settings, error, ffmpeg_commands, time)
            VALUES (?, ?, ?, ?, ?, ?, ?);
            """,
            json.dumps([file.model_dump(mode="json") for file in task.input]),
            str(task.output),
            task.args.model_dump_json(),
            task.settings.model_dump_json(),
            json.dumps(task.error, ensure_ascii=False),
            task.ffmpeg_commands,
            datetime.now(timezone.utc).isoformat(),
        )
