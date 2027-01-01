import re
from datetime import datetime, timedelta
from pathlib import Path
from typing import Annotated, Literal, Optional
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import AnyHttpUrl, BaseModel, Field, field_validator, model_validator

from .const import Language


class TranscodeSettings(BaseModel):
    # General Settings
    overwrite: bool = False
    delete_source: bool = True
    retry: int = Field(default=3, ge=0, le=8)

    # Video Transcoder Settings
    preset: int = Field(default=6, ge=0, le=12)
    max_bitrate_mb: float = Field(default=88.8, ge=0.1, le=338)
    overshoot_pct: int = Field(default=100, ge=0, le=100)
    undershoot_pct: int = Field(default=10, ge=0, le=100)
    minsection_pct: int = Field(default=80, ge=0, le=100)
    maxsection_pct: int = Field(default=6000, ge=0, le=10000)
    keyint: str = Field(default="6s", pattern=r"^[0-9]+s?$")
    lookahead: int = Field(default=120, ge=0, le=120)
    scd: bool = True

    # Image Transcoder Settings
    crf: int = Field(default=6, ge=0, le=63)
    cpu_used: int = Field(default=3, ge=0, le=12)


class WhisperSettings(BaseModel):
    # whisper settings
    max_length_segment: int = Field(default=38, ge=10, le=100)
    voice_temperature: float = Field(default=0.0, ge=0.0, le=1.0)
    no_speech_threshold: float = Field(default=0.5, ge=0.0, le=1.0)
    entropy_thold: float = Field(default=2.3, ge=0.0, le=8.0)
    logprob_thold: float = Field(default=-1.0, ge=-8.0, le=0.0)
    max_context: int = Field(default=-1, ge=-1, le=5120)
    suppress_nst: bool = False
    no_fallback: bool = False

    # VAD settings
    voice_speech_duration: int = Field(default=30, ge=0, le=300)
    voice_minimum_silence_duration: int = Field(default=300, ge=0, le=1000)
    voice_threshold: float = Field(default=0.63, ge=0.0, le=1.0)


class LLMTranslateArgs(BaseModel):
    original: Language
    destination: Language


class LLMTaskInfo(BaseModel):
    type: Literal["llm"] = "llm"
    input: Path
    output: Path
    args: LLMTranslateArgs
    worker_id: str | None = None
    overwrite: bool | None = None


class VirtualDeviceSettings(BaseModel):
    model_config = {"str_strip_whitespace": True}

    alias: str = Field(min_length=1)
    base_url: AnyHttpUrl
    api_key: str = Field(default="", repr=False, pattern=r"^[!-~]*$")
    model: str = Field(min_length=1)

    @field_validator("base_url")
    @classmethod
    def validate_base_url(cls, url):
        if url.username or url.password or url.query is not None or url.fragment is not None:
            raise ValueError("Use a base URL without credentials, query or fragment")
        return url


class Message(BaseModel):
    role: Literal["system", "user", "assistant"]
    content: str


class TranslatorSettings(WhisperSettings):
    default_worker_id: str | None = None
    llm_type: Literal["openai-api", "local"] = "openai-api"
    llm_key: str | None = None
    max_tokens: int = Field(default=8000, ge=500, le=32000)
    max_input: int = Field(default=330, ge=30, le=8000)
    prompt: list[Message] = [
        Message(
            role="system",
            content=(
                "You are a professional and accurate subtitle translator.\n"
                "Translate each input line into the target language independently, using surrounding lines "
                "only for contextual understanding.\n\n"
                "Strictly follow these rules:\n"
                "1. Return exactly one non-empty and simple-text-only translated line per input line. "
                "Never merge, split, omit, or add lines. No explanations, headings, reasoning, Markdown "
                "formatting, or blank lines.\n"
                "2. Each input line begins with an index, such as `[1]`, `[2]`, or `[3]`. The format for input "
                "and output should be `[index] text`. You must preserve the index exactly as provided in "
                "the output line.\n"
                "3. Do not infer or invent information beyond the source text. Surrounding lines only for "
                "you to understand the context."
            ),
        )
    ]
    temperature: float = Field(default=0.13, ge=0, le=2)


class VideoInfo(BaseModel):
    path: Path
    size: int
    codec: str
    width: int
    height: int
    sar: str
    pix_fmt: str
    color_space: str
    color_transfer: str
    color_primaries: str
    bit_rate: int
    frame_rate: float = Field(ge=0, allow_inf_nan=False)
    duration: float = Field(gt=0, allow_inf_nan=False)
    audio_bit_rate: int

    model_config = {"json_encoders": {Path: lambda p: str(p.resolve())}}

    @field_validator("audio_bit_rate")
    def validate_audio_bit_rate(cls, v):
        return min(256000, max(128000, v)) if v > 0 else v


class VideoTranscodeArgs(BaseModel):
    pix_fmt: str
    zscale: str
    sar_fix: str = ""
    video_br: int = Field(ge=0)
    audio_br: int = Field(ge=0)
    rotate: Optional[int] = Field(default=None, ge=0, le=6)
    trim_start: int = Field(default=0, ge=0, strict=True)
    trim_end: int = Field(default=0, ge=0, strict=True)
    subtitle: Optional[Language] = None
    tran: Optional[Language] = None
    tran_inmediate: bool = False


class VideoTaskInfo(BaseModel):
    type: Literal["video", "whisper", "whisper_llm", "whisper_video", "whisper_video_llm"]
    transcode_worker_id: str | None = None
    whisper_worker_id: str | None = None
    llm_worker_id: str | None = None
    input: list[VideoInfo]
    output: Path
    args: VideoTranscodeArgs
    settings: TranscodeSettings

    @model_validator(mode="after")
    def validate_pipeline(self):
        if ("whisper" in self.type) != bool(self.args.subtitle):
            raise ValueError("Select a subtitle language only for Whisper tasks")
        if ("llm" in self.type) != bool(self.args.tran):
            raise ValueError("Translation requires a target language and an LLM task type")
        if self.args.tran and self.args.tran == self.args.subtitle:
            raise ValueError("Choose a different target language")
        if "video" in self.type and self.args.video_br <= 0:
            raise ValueError("Video encoding requires a positive bitrate")
        if sum(f.duration for f in self.input) <= self.args.trim_start + self.args.trim_end:
            raise ValueError("Trimming must leave a positive output duration.")
        return self


class ImageInfo(BaseModel):
    path: Path
    size: int
    width: int
    height: int
    sar: str
    pix_fmt: str
    color_space: str
    color_transfer: str
    color_primaries: str


class ImageInfoForTask(ImageInfo):
    output_name: str
    sar_fix: str
    output_pix_fmt: str
    zscale: str
    rotate: Optional[int] = Field(default=None, ge=0, le=6)


class ImageTranscodeArgs(BaseModel):
    crf: int = Field(ge=0, le=63)
    cpu_used: int = Field(ge=0, le=12)


class ImageTaskInfo(BaseModel):
    type: Literal["photo"]
    transcode_worker_id: str | None = None
    input: list[ImageInfoForTask]
    output: Path
    args: ImageTranscodeArgs
    settings: TranscodeSettings


class ApiPath(BaseModel):
    dir: list[str]
    file: list[str]


class ApiSort(BaseModel):
    uid: int
    last: Optional[int] = None
    next: Optional[int] = None
    grouped: bool = False


class PrefixRule(BaseModel):
    mode: Literal["normal", "regular"] = "normal"
    find: str = Field(min_length=1, max_length=1024)

    @model_validator(mode="after")
    def validate_pattern(self):
        if self.mode == "regular":
            if re.fullmatch(r"/.*/[imsuy]*g[gimsuy]*", self.find):
                raise ValueError("Use a Python pattern without / delimiters or flags.")
            try:
                re.compile(self.find)
            except re.error as error:
                raise ValueError(str(error)) from error
        return self

    def match(self, path: str) -> tuple[int, re.Match | None]:
        if self.mode == "normal":
            return (len(self.find) if path.startswith(self.find) else -1), None
        match = re.match(self.find, path)
        return (match.end() if match else -1), match


def match_prefix(path, mode, rules):
    length, selected, capture = -1, None, None
    for rule in rules:
        end, match = rule.match(path)
        if end > length:
            length, selected, capture = end, rule, match
            if mode == "manual":
                break
    return length, selected, capture


class SystemSettings(BaseModel):
    log_level: Literal["ERROR", "WARNING", "INFO", "DEBUG"] = "ERROR"
    expiry_hours: int = Field(default=720, ge=1, le=8760)

    prefix_mode: Literal["longest first", "manual"] = "longest first"
    hidden_prefixes: list[PrefixRule] = []

    def display_path(self, path: str, *, folder=False) -> str:
        # Match only the directory portion; a pattern must never eat a filename.
        directory = path.rstrip("/") + "/" if folder else path[: path.rfind("/") + 1]
        end, _, _ = match_prefix(directory, self.prefix_mode, self.hidden_prefixes)
        if end <= 0:
            return path
        return path[end:].lstrip("/") or "."

    @property
    def expiry_seconds(self) -> int:
        return self.expiry_hours * 3600


class Rule(PrefixRule):
    replace: str

    @model_validator(mode="after")
    def validate_replacement(self):
        if self.mode == "regular":
            try:
                re.compile(self.find).sub(self.replace, "", count=1)
            except (re.error, IndexError) as error:
                raise ValueError(str(error)) from error
        return self


ClockTime = Annotated[str, Field(pattern=r"^(?:[01][0-9]|2[0-3]):[0-5][0-9]$")]


class LLMBusyTime(BaseModel):
    start: ClockTime
    end: ClockTime
    zone: str

    @model_validator(mode="after")
    def validate_window(self):
        if self.start == self.end:
            raise ValueError("Choose different start and end times")
        try:
            ZoneInfo(self.zone)
        except (ZoneInfoNotFoundError, OSError) as error:
            raise ValueError("Unknown time zone") from error
        return self

    def active_date(self, timestamp) -> str | None:
        """Identify a busy window by the local date it started, even after midnight."""
        local = datetime.fromtimestamp(timestamp, ZoneInfo(self.zone))
        clock = local.strftime("%H:%M")
        if self.start > self.end and clock < self.end:
            return (local.date() - timedelta(days=1)).isoformat()
        if clock >= self.start and (self.start > self.end or clock < self.end):
            return local.date().isoformat()
        return None


class DeviceSettings(BaseModel):
    alias: str = ""
    mode: Literal["longest first", "manual"] = "longest first"
    rules: list[Rule] = []
    asr_model: str = ""
    vad_model: str = ""
    llm_model: str = ""
    llm_busy: LLMBusyTime | None = None
    backend: str = ""
    whisper_device: Literal["cpu", "gpu", "npu"] = "cpu"

    def translate(self, path: str) -> str:
        end, rule, match = match_prefix(path, self.mode, self.rules)
        if rule is None:
            return path
        prefix = match.expand(rule.replace) if match else rule.replace
        return prefix + path[end:]


class ToolPresence(BaseModel):
    ffmpeg: bool
    whisper: bool
    llm: list[str]


class ProbeResult(BaseModel):
    id: str
    error: str | None = None


class ToolCheck(ProbeResult):
    presence: ToolPresence | None = None


class Inventory(BaseModel):
    name: str
    cpu: str
    cores: int
    gpu: str
    memory: int = Field(gt=0)
    memory_info: str = ""
    os: str
    tools: dict[str, str]
    plugins: dict[str, str]
    ffmpeg: bool
    whisper: bool
    whisper_gpu: bool
    whisper_npu: bool = False
    benchmark_seconds: float = Field(default=0, ge=0, allow_inf_nan=False)


class Enrollment(BaseModel):
    code: str
    inventory: Inventory


class Dialogue(BaseModel):
    prompt: str = Field(max_length=65536)
    output: str = Field(max_length=65536)


class Report(BaseModel):
    lease: str
    request_load: bool = False
    phase: Literal["video", "photo", "audio", "whisper", "llm"]
    seconds: float = Field(ge=0, allow_inf_nan=False)
    audio_seconds: float = Field(default=0, ge=0, allow_inf_nan=False)
    photo_seconds: list[Annotated[float, Field(gt=0, allow_inf_nan=False)]] = Field(
        default_factory=list
    )
    progress: float = Field(ge=0, le=100)
    detail: str = Field(max_length=4096)
    dialogue: Dialogue | None = None
    metrics: dict[
        Literal[
            "frame",
            "fps",
            "stream_0_0_q",
            "bitrate",
            "total_size",
            "dup_frames",
            "drop_frames",
            "speed",
        ],
        Annotated[str, Field(max_length=64)],
    ] = Field(default_factory=dict)
    state: Literal["running", "done", "failed"]


class ModelListing(ApiPath):
    id: str
    error: str | None = None


class InputCheck(BaseModel):
    lease: str
    sha256: list[str] = Field(default_factory=list)
    error: str | None = None


class Heartbeat(BaseModel):
    input_check: InputCheck | None = None
    mapping: ProbeResult | None = None
    ls: ModelListing | None = None
    check: ToolCheck | None = None
    background: bool = False
    can_stop: bool = False
    inventory: Inventory | None = None
    cpu: float = Field(ge=0, le=100)
    memory: int = Field(ge=0)
    offline: bool = False
    reports: list[Report] = Field(max_length=2)

    @model_validator(mode="after")
    def unique_reports(self):
        if len({report.lease for report in self.reports}) != len(self.reports):
            raise ValueError("Duplicate task lease")
        return self
