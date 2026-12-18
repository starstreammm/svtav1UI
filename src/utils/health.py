import asyncio
import os
import subprocess
from pathlib import Path

from pydantic import BaseModel

from models import ImageTaskInfo, TranslatorSettings, VideoTaskInfo


CHECKING = "Checking availability…"
PROBE_TIMEOUT = 5


class FunctionHealth(BaseModel):
    # None means the function is ready. Any other value explains the lock.
    ffmpeg: str | None = CHECKING
    video: str | None = CHECKING
    image: str | None = CHECKING
    translator: str | None = CHECKING

    def task_error(self, task: VideoTaskInfo | ImageTaskInfo) -> str | None:
        if isinstance(task, ImageTaskInfo):
            return self.image
        if task.args.video_br <= 0 and not task.args.subtitle:
            return "Select a subtitle language or enable video encoding."
        media = self.video if task.args.video_br > 0 else self.ffmpeg
        if task.args.subtitle or task.args.tran:
            return media or self.translator
        return media


def _command(*args: str) -> bytes | None:
    try:
        return subprocess.run(
            args,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            timeout=PROBE_TIMEOUT,
            check=True,
        ).stdout
    except (OSError, subprocess.SubprocessError):
        return None


def _readable_file(path: Path) -> bool:
    try:
        return path.is_file() and os.access(path, os.R_OK)
    except (OSError, ValueError):
        return False


def _check_mlx(key: str) -> bool:
    from mlx_lm import load  # type: ignore

    path = Path(key)
    if not path.exists() and not path.is_absolute():
        from huggingface_hub import HfApi, try_to_load_from_cache  # type: ignore
        from huggingface_hub.utils import validate_repo_id  # type: ignore

        validate_repo_id(key)
        cached = try_to_load_from_cache(key, "config.json")
        if isinstance(cached, str):
            path = Path(cached).parent
        else:
            # Check remote model availability without downloading its weights.
            info = HfApi().model_info(key, timeout=PROBE_TIMEOUT)
            names = {entry.rfilename for entry in info.siblings or []}
            return "config.json" in names and any(
                name.startswith("model") and name.endswith(".safetensors")
                for name in names
            )
    if not path.is_dir():
        return False
    load(str(path), lazy=True)
    return True


def _translator_error(settings: TranslatorSettings) -> str | None:
    if _command("whisper-cli", "--help") is None:
        return "whisper-cli is unavailable."
    asr = settings.asr_model
    if asr is None or asr.suffix.lower() != ".bin" or not _readable_file(asr):
        return "Select a readable Whisper ASR model (.bin)."
    if settings.vad_model is not None and not _readable_file(settings.vad_model):
        return "The configured Whisper VAD model is unreadable."
    if not settings.llm_key:
        return "Configure the LLM provider and model."

    try:
        if settings.llm_type == "openai-api":
            from utils.llm import _openai

            provider = _openai(settings)
            with provider.client as client:
                models = client.with_options(
                    timeout=PROBE_TIMEOUT, max_retries=0
                ).models.list()
                if not any(model.id == provider.model for model in models):
                    return "The configured model is unavailable from the OpenAI API."
        elif settings.llm_type == "mlx":
            if not _check_mlx(settings.llm_key):
                return "The configured MLX model is unavailable."
        else:
            from llama_cpp import Llama  # type: ignore

            # Read model metadata without allocating inference weights.
            model = Llama(model_path=settings.llm_key, vocab_only=True, verbose=False)
            model.close()
    except ImportError:
        return f"The {settings.llm_type} backend is unavailable."
    except Exception:
        # Provider errors can contain the URL or credentials. Expose only the reason category.
        return f"Could not access the configured {settings.llm_type} model."
    return None


class Health:
    def __init__(self):
        self.status = FunctionHealth()
        self._media_check = asyncio.Lock()
        self._pending: TranslatorSettings | None = None
        self._worker: asyncio.Task | None = None

    async def refresh_all(self, settings: TranslatorSettings) -> None:
        if self._media_check.locked():
            return
        async with self._media_check:
            self.refresh_translator(settings)
            self.status.ffmpeg = self.status.video = self.status.image = CHECKING
            await self._check_media()

    async def _check_media(self) -> None:
        encoders, ffprobe = await asyncio.gather(
            asyncio.to_thread(_command, "ffmpeg", "-hide_banner", "-encoders"),
            asyncio.to_thread(_command, "ffprobe", "-version"),
        )
        error = None
        if encoders is None:
            error = "FFmpeg is unavailable."
        elif ffprobe is None:
            error = "ffprobe is unavailable."
        names = {
            fields[1]
            for line in (encoders or b"").splitlines()
            if len(fields := line.split()) >= 2 and fields[0].startswith(b"V")
        }
        self.status.ffmpeg = error
        self.status.video = error or (
            None
            if b"libsvtav1" in names
            else "FFmpeg lacks the libsvtav1 video encoder."
        )
        self.status.image = error or (
            None
            if b"libaom-av1" in names
            else "FFmpeg lacks the libaom-av1 image encoder."
        )

    def refresh_translator(self, settings: TranslatorSettings) -> None:
        self.status.translator = CHECKING
        self._pending = settings
        if self._worker is None or self._worker.done():
            self._worker = asyncio.create_task(self._check_pending())

    async def _check_pending(self) -> None:
        while self._pending is not None:
            settings, self._pending = self._pending, None
            error = await asyncio.to_thread(_translator_error, settings)
            if self._pending is None:
                self.status.translator = error

    async def close(self) -> None:
        self._pending = None
        if self._worker is not None:
            await self._worker


health = Health()
