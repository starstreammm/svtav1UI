from __future__ import annotations

import shlex
import psutil
import asyncio
import json
from pathlib import Path
from datetime import datetime, timezone
from copy import deepcopy

from models import (
    ImageInfoForTask,
    ImageTranscodeArgs,
    ImageWaiting,
    ImageRunning,
    ImageRunningItem,
    ImageErrorItem,
    ImageCompletedItem,
)
from utils import insert_waiting
from utils.errors import is_missing_file, save_task_error
from utils.logger import LoggerBase as lg
from utils.eta import ETA
from utils.timer import Timer
from utils.database import Database as db
from utils.task_info import TaskInfo


class Image:
    def __init__(self, task: ImageWaiting):
        if not task.output.is_dir():
            raise FileNotFoundError(
                f"Output directory {task.output} is missing or not a directory."
            )

        self.logic_cores = psutil.cpu_count() or 1
        self.task = task
        self.semaphore = asyncio.Semaphore(max(1, int(self.logic_cores / 6)))
        self.timer = Timer()

        self.progress = ImageRunning.model_validate(task.model_dump(exclude={"error"}))
        self.progress.pending = deepcopy(task.input)

        self.worker: asyncio.Task = asyncio.create_task(self._worker())
        self.start_next = asyncio.Event()
        self.start_next.set()
        self.workers: list[_ImageWorker] = []
        self.callbacks: list[asyncio.Task] = []
        self.missing_files: set[Path] = set()

    def get_progress(self):
        self.progress.consumed_time = self.timer.total()
        return self.progress

    def resume(self):
        self.timer.resume()
        self.start_next.set()
        for worker in self.workers:
            worker.resume()

    def pause(self):
        self.timer.suspend()
        for worker in self.workers:
            worker.pause()

    async def pause_start_next(self):
        self.start_next.clear()
        for worker in self.workers:
            await worker.wait()

    async def cancel(self, sig: str):
        self.worker.cancel(sig)
        try:
            await self.worker
        except asyncio.CancelledError:
            pass

    async def wait(self):
        await self.worker

    async def _worker(self):
        try:
            # run command for each file
            while self.progress.pending:
                # Start next task check
                await self.semaphore.acquire()
                if not self.start_next.is_set():
                    self.semaphore.release()
                    self.timer.suspend()
                    await self.start_next.wait()
                    continue

                file = self.progress.pending.pop(0)
                self.progress.running.append(
                    ImageRunningItem.model_validate(file.model_dump())
                )
                worker = _ImageWorker(
                    args=self.task.args,
                    file=file,
                    overwrite=self.task.settings.overwrite,
                    output=self.task.output,
                )
                self.workers.append(worker)
                self.callbacks.append(
                    asyncio.create_task(
                        self._callback(worker, self.task.settings.delete_source)
                    )
                )

            # wait for all workers to finish
            for cb in self.callbacks:
                await asyncio.shield(cb)

        except asyncio.CancelledError as e:
            # Cancel the complete processing chain, including output probes.
            for cb in self.callbacks:
                cb.cancel(str(e))
            for worker in self.workers:
                if not worker.worker.done() and not worker.worker.cancelling():
                    worker.worker.cancel(str(e))
            await asyncio.gather(
                *self.callbacks,
                *(worker.worker for worker in self.workers),
                return_exceptions=True,
            )

            if not str(e) == "task":
                completed_files = [f.input.path for f in self.progress.completed]
                self.task.input = [
                    f for f in self.task.input if f.path not in completed_files
                ]
                try:
                    # A disconnected disk must not prevent saving interrupted work.
                    self.task.settings.overwrite = True
                    insert_waiting(self.task, validate_inputs=False)
                except Exception:
                    lg.exception("Failed to save interrupted image task")
            raise e
        else:
            if len(self.progress.error) > 0:
                self._onFailed()
        finally:
            if len(self.progress.completed) > 0:
                self._onSuccess()

    async def _callback(self, task: _ImageWorker, delete_source: bool):
        try:
            await task.wait()
            output_info = TaskInfo(task.output)
            await output_info.wait()  # Wait for ffprobe to finish
            self.progress.completed.append(
                ImageCompletedItem(
                    input=task.file,
                    output=output_info.response_info(),  # pyright: ignore
                    consumed_time=task.timer.total(),
                )
            )
            if delete_source:
                try:
                    task.file.path.unlink(missing_ok=True)
                    if len(list(task.file.path.parent.iterdir())) == 0:
                        task.file.path.parent.rmdir()
                except Exception as e:
                    lg.error(f"Failed to delete source file {task.file.path}: {e}")
        except asyncio.CancelledError:
            raise
        except Exception as e:
            lg.error(f"Image transcoding {task.file.path.name}: {e}")
            if (
                is_missing_file(e)
                or not task.file.path.is_file()
                or not self.task.output.is_dir()
            ):
                self.missing_files.add(task.file.path)
            self.progress.error.append(
                ImageErrorItem(**task.file.model_dump(), error=str(e))
            )
        finally:
            self.semaphore.release()
            for i, w in enumerate(self.progress.running):
                if w.path == task.file.path:
                    self.progress.running.pop(i)
                    break

    def _onSuccess(self):
        db.execute(
            """
                INSERT INTO completed 
                (type, input, output, args, total_consumed, finished_time) 
                VALUES ('image', ?, ?, ?, ?, ?);
            """,
            json.dumps(
                [f.input.model_dump(mode="json") for f in self.progress.completed]
            ),
            json.dumps(
                [f.output.model_dump(mode="json") for f in self.progress.completed]
            ),
            self.task.args.model_dump_json(),
            str(self.timer.total()).split(".")[0],
            datetime.now(timezone.utc).isoformat(),
        )

    def _onFailed(self):
        # Keep missing inputs separate so they do not spend other files' retries.
        for missing in (True, False):
            errors = [
                error
                for error in self.progress.error
                if (error.path in self.missing_files) == missing
            ]
            if not errors:
                continue
            task = self.task.model_copy(deep=True)
            task.input = [
                ImageInfoForTask.model_validate(e.model_dump()) for e in errors
            ]
            task.eta.pixel_count = [file.width * file.height for file in task.input]
            message = "\n".join(f"{e.path.name}: {e.error}" for e in errors)
            error = FileNotFoundError(message) if missing else RuntimeError(message)
            failed_paths = {file.path for file in task.input}
            save_task_error(
                task,
                error,
                preserve_uid=missing or not self.missing_files,
                ffmpeg_commands=[
                    worker.command
                    for worker in self.workers
                    if worker.file.path in failed_paths and worker.command is not None
                ],
            )


class _ImageWorker:
    def __init__(
        self,
        args: ImageTranscodeArgs,
        file: ImageInfoForTask,
        overwrite: bool,
        output: Path,
    ):
        self.output = output / f"{file.output_name}.avif"

        self.args = args
        self.file = file
        self.overwrite = overwrite
        self.command: str | None = None
        self.worker = asyncio.create_task(self._worker())
        self.proc: asyncio.subprocess.Process | None = None
        self.psutil_proc: psutil.Process | None = None
        self.timer = Timer()

    async def wait(self):
        await self.worker

    def resume(self):
        if self.worker.done() or self.psutil_proc is None:
            return
        try:
            self.psutil_proc.resume()
        except psutil.NoSuchProcess:
            pass
        else:
            self.timer.resume()

    def pause(self):
        if self.worker.done() or self.psutil_proc is None:
            return
        try:
            self.psutil_proc.suspend()
        except psutil.NoSuchProcess:
            pass
        else:
            self.timer.suspend()

    async def cancel(self, sig: str):
        if self.worker.done():
            return
        self.worker.cancel(sig)
        await self.worker

    async def _worker(self):
        try:
            if not self.file.path.is_file() or not self.output.parent.is_dir():
                raise FileNotFoundError(
                    f"Input or output directory missing: {self.file.path}"
                )
            if self.output.exists() and not self.overwrite:
                raise FileExistsError(f"Output file {self.output} already exists.")
            command = self._command()
            self.proc = await asyncio.create_subprocess_exec(
                *command,
                stdout=asyncio.subprocess.DEVNULL,
                stderr=asyncio.subprocess.PIPE,
            )
            self.command = shlex.join(command)
            lg.debug(f"Initialized Image task: {self.command}")
            self.psutil_proc = psutil.Process(self.proc.pid)
            _, stderr = await self.proc.communicate()
            stderr = stderr.decode(errors="ignore") if stderr else None

            if self.proc.returncode != 0:
                if not stderr:
                    error_message = "Unknown error occurred."
                else:
                    error_message = f"{self.file.path.name}: {stderr}"

                lg.error(
                    f"Process exited with code {self.proc.returncode}: {error_message}"
                )
                raise RuntimeError(f"Code {self.proc.returncode}: {error_message}")

            ETA.insert_image_history(
                self.file,
                self.args,
                int(self.timer.total().total_seconds()),
            )
        except asyncio.CancelledError as e:
            if self.proc is not None:
                if self.proc.returncode is None:
                    try:
                        self.proc.kill()
                    except ProcessLookupError:
                        pass
                await self.proc.communicate()
                try:
                    self.output.unlink(missing_ok=True)
                except OSError as error:
                    lg.error(f"Failed to remove partial image {self.output}: {error}")
            raise e

    def _command(self) -> list[str]:
        filters = []

        # scale fix
        if self.file.sar_fix:
            filters.append(self.file.sar_fix)
        elif self.file.width % 2 != 0 or self.file.height % 2 != 0:
            filters.append("pad=ceil(iw/2)*2:ceil(ih/2)*2")

        # rotate
        if self.file.rotate is not None:
            if self.file.rotate in range(0, 4):
                filters.append(f"transpose={self.file.rotate}")
            elif self.file.rotate == 4:
                filters.append("hflip")
            elif self.file.rotate == 5:
                filters.append("hflip,transpose=2,transpose=2")
            elif self.file.rotate == 6:
                filters.append("transpose=2,transpose=2")

        # default filter
        filters.append("setsar=1")
        filters.append(self.file.zscale)
        filters.append(f"format={self.file.output_pix_fmt}")

        cmd = [
            "ffmpeg",
            "-v",
            "error",
            "-y" if self.overwrite else "-n",
            "-i",
            str(self.file.path.resolve()),
            "-c:v",
            "libaom-av1",
            "-crf",
            str(self.args.crf),
            "-cpu-used",
            str(self.args.cpu_used),
            "-still-picture",
            "1",
            "-vf",
            ",".join(filters),
            "-pix_fmt",
            self.file.output_pix_fmt,
            str(self.output.resolve()),
        ]

        return cmd
