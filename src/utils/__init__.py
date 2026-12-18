import json
from pathlib import Path
from pydantic_core import ValidationError

from utils.eta import ETA
from utils.database import SORT_INCREMENT, Database as db
from models import (
    VideoTaskInfo,
    ImageTaskInfo,
    VideoWaiting,
    ImageWaiting,
    VideoETAInfo,
    ImageETAInfo,
    VideoInfo,
    ImageInfoForTask,
    VideoTranscodeArgs,
    ImageTranscodeArgs,
    TranscodeSettings,
    ApiWaiting,
)


def fetch_task(row) -> ImageTaskInfo | VideoTaskInfo:
    try:
        return ImageTaskInfo(
            input=[
                ImageInfoForTask.model_validate(f) for f in json.loads(row["input"])
            ],
            output=Path(row["output"]),
            args=ImageTranscodeArgs.model_validate_json(row["args"]),
            settings=TranscodeSettings.model_validate_json(row["settings"]),
        )
    except ValidationError:
        return VideoTaskInfo(
            input=[VideoInfo.model_validate(f) for f in json.loads(row["input"])],
            output=Path(row["output"]),
            args=VideoTranscodeArgs.model_validate_json(row["args"]),
            settings=TranscodeSettings.model_validate_json(row["settings"]),
        )


def fetch_ApiWaiting(row) -> ApiWaiting:
    task_info = fetch_task(row)
    if isinstance(task_info, ImageTaskInfo):
        return ImageWaiting(
            **task_info.model_dump(),
            uid=row["uid"],
            sort=row["sort"],
            eta=ImageETAInfo.model_validate_json(row["eta"]),
            retry=row["retry"],
            error=json.loads(row["error"]),
            ffmpeg_commands=row["ffmpeg_commands"],
        )
    else:
        return VideoWaiting(
            **task_info.model_dump(),
            uid=row["uid"],
            sort=row["sort"],
            eta=VideoETAInfo.model_validate_json(row["eta"]),
            retry=row["retry"],
            error=json.loads(row["error"]),
            ffmpeg_commands=row["ffmpeg_commands"],
        )


def waiting_values(task: VideoTaskInfo | ImageTaskInfo) -> tuple[str, ...]:
    eta = (
        task.eta
        if isinstance(task, VideoWaiting | ImageWaiting)
        else ETA.get_info(task)
    )
    return (
        eta.model_dump_json(),
        json.dumps([f.model_dump(mode="json") for f in task.input], ensure_ascii=False),
        str(task.output.resolve()),
        task.args.model_dump_json(),
        task.settings.model_dump_json(),
    )


def insert_waiting(
    task: ApiWaiting | VideoTaskInfo | ImageTaskInfo,
    priority: bool = False,
    *,
    validate_inputs: bool = True,
    preserve_uid: bool = True,
) -> int:
    if validate_inputs and not all(f.path.is_file() for f in task.input):
        raise FileNotFoundError("One or more input files are missing.")

    sort = (
        getattr(task, "sort")
        if hasattr(task, "sort")
        else (
            ((db.fetchone("SELECT MIN(sort) FROM waiting;"))[0] or 0) / 2
            if priority
            else (
                ((db.fetchone("SELECT MAX(sort) FROM waiting;"))[0] or 0)
                + SORT_INCREMENT
            )
        )
    )

    uid = getattr(task, "uid", None) if preserve_uid else None
    return db.execute(
        f"""
        INSERT INTO waiting
        ({"uid, " if uid is not None else ""}sort, eta, input, output, args, settings, retry, error, ffmpeg_commands)
        VALUES ({"?, " if uid is not None else ""}?, ?, ?, ?, ?, ?, ?, ?, ?);
        """,
        *([uid] if uid is not None else []),
        sort,
        *waiting_values(task),
        getattr(task, "retry", 0),
        json.dumps(getattr(task, "error", []), ensure_ascii=False),
        getattr(task, "ffmpeg_commands", ""),
    )
