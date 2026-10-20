"""Run with PYTHONPATH=api .venv/bin/python -m unittest discover -s tests."""
import asyncio
import logging
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from models import ImageETAInfo, ImageInfoForTask, ImageTranscodeArgs, ImageWaiting, TranscodeSettings
from utils import fetch_ApiWaiting, insert_waiting
from utils.database import Database as db
from utils.image import Image, _ImageWorker
from utils.logger import LoggerBase


class ImageShutdownTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.log_patch = patch.object(LoggerBase, '_log', Mock(spec=logging.Logger))
        self.log_patch.start()
        self.addCleanup(self.log_patch.stop)
        self.db_patch = patch('utils.database.DB_PATH', self.root / 'test.db')
        self.db_patch.start()
        self.addCleanup(self.db_patch.stop)
        db.init()
        self.addCleanup(db.close)
        self.output = self.root / 'disk'
        self.output.mkdir()
        self.files = []
        for index in range(3):
            path = self.output / f'{index}.png'
            path.touch()
            self.files.append(ImageInfoForTask(
                path=path, output_name=str(index), size=1, width=2, height=2,
                sar='1:1', pix_fmt='yuv420p', color_space='', color_transfer='',
                color_primaries='', sar_fix='', output_pix_fmt='yuv420p', zscale='',
            ))
        self.task = ImageWaiting(
            uid=1, sort=512, input=self.files, output=self.output,
            args=ImageTranscodeArgs(crf=6, cpu_used=3),
            settings=TranscodeSettings(delete_source=False),
            eta=ImageETAInfo(pixel_count=[4] * 3, cpu_used=3),
        )

    def disconnect(self):
        for file in self.files:
            file.path.unlink()
        self.output.rmdir()

    async def test_shutdown_saves_missing_pending_files_and_drains_workers(self):
        started = asyncio.Event()
        async def encoding(worker):
            started.set()
            await asyncio.Event().wait()

        with patch.object(_ImageWorker, '_worker', encoding), patch('utils.image.psutil.cpu_count', return_value=6):
            image = Image(self.task)
            await started.wait()
            self.assertEqual(len(image.progress.pending), 2)
            self.disconnect()
            await asyncio.wait_for(image.cancel('system'), 1)
            self.assertTrue(all(cb.done() for cb in image.callbacks))
            self.assertTrue(all(worker.worker.done() for worker in image.workers))

        saved = fetch_ApiWaiting(db.fetchone('SELECT * FROM waiting;'))
        self.assertEqual([f.path for f in saved.input], [f.path for f in self.files])
        with self.assertRaises(FileNotFoundError):
            insert_waiting(self.task)  # New submissions still validate their inputs.

    async def test_save_failure_does_not_replace_shutdown_cancellation(self):
        image = Image(self.task)
        image.start_next.clear()
        await asyncio.sleep(0)
        with patch('utils.image.insert_waiting', side_effect=OSError('database unavailable')):
            await asyncio.wait_for(image.cancel('system'), 1)
        self.assertTrue(image.worker.cancelled())

    async def test_user_cancel_does_not_requeue(self):
        image = Image(self.task)
        image.start_next.clear()
        await asyncio.sleep(0)
        self.disconnect()
        await asyncio.wait_for(image.cancel('task'), 1)
        self.assertIsNone(db.fetchone('SELECT * FROM waiting;'))

    async def test_shutdown_cancels_output_probe(self):
        probing = asyncio.Event()
        stopped = asyncio.Event()
        async def encoding(worker):
            pass
        class Probe:
            def __init__(self, path):
                pass
            async def wait(self):
                probing.set()
                try:
                    await asyncio.Event().wait()
                finally:
                    stopped.set()
        with patch.object(_ImageWorker, '_worker', encoding), patch('utils.image.TaskInfo', Probe):
            image = Image(self.task)
            await probing.wait()
            self.disconnect()
            await asyncio.wait_for(image.cancel('system'), 1)
            self.assertTrue(stopped.is_set())
            self.assertTrue(all(cb.done() for cb in image.callbacks))

    async def test_output_probe_failure_is_recorded_and_retry_preserved(self):
        async def encoding(worker):
            pass
        self.task.retry = 1
        with patch.object(_ImageWorker, '_worker', encoding), patch('utils.image.TaskInfo', side_effect=FileNotFoundError('disk removed')):
            image = Image(self.task)
            await asyncio.wait_for(image.wait(), 1)
        self.assertEqual(len(image.progress.error), 3)
        saved = fetch_ApiWaiting(db.fetchone('SELECT * FROM waiting;'))
        self.assertEqual(saved.retry, 2)

    async def test_existing_output_is_recorded_as_failure(self):
        for file in self.files:
            (self.output / f'{file.output_name}.avif').touch()
        image = Image(self.task)
        await asyncio.wait_for(image.wait(), 1)
        self.assertEqual(len(image.progress.error), 3)
        self.assertEqual(image.progress.running, [])

    async def test_shutdown_kills_active_process_after_disk_removal(self):
        command = [sys.executable, '-c', 'import time; time.sleep(60)']
        with patch.object(_ImageWorker, '_command', return_value=command), patch('utils.image.psutil.cpu_count', return_value=6):
            image = Image(self.task)
            async def started():
                while not image.workers or image.workers[0].proc is None:
                    await asyncio.sleep(0.01)
            await asyncio.wait_for(started(), 3)
            proc = image.workers[0].proc
            self.disconnect()
            await asyncio.wait_for(image.cancel('system'), 3)
            self.assertIsNotNone(proc.returncode)

    async def test_cancel_during_process_startup(self):
        starting = asyncio.Event()
        async def spawn(*args, **kwargs):
            starting.set()
            await asyncio.Event().wait()
        with patch('utils.image.asyncio.create_subprocess_exec', spawn):
            worker = _ImageWorker(self.task.args, self.files[0], False, self.output)
            await starting.wait()
            with self.assertRaises(asyncio.CancelledError):
                await asyncio.wait_for(worker.cancel('system'), 1)
            self.assertTrue(worker.worker.cancelled())


if __name__ == '__main__':
    unittest.main()
