import asyncio
import json
from pathlib import Path
from typing import Literal

from natsort import natsorted
from pydantic import BaseModel
from pypinyin import lazy_pinyin

from .const import STAGING_NAME, Codec, ImageSuffixs, VideoSuffixs
from .logs import log
from .models import ImageInfo, ImageInfoForTask, VideoInfo, VideoTranscodeArgs


class VideoTaskSpawnResponse(BaseModel):
    info: VideoInfo
    args: VideoTranscodeArgs


def svt_format(pix_fmt: str) -> str:
    # libsvtav1 accepts 8- and 10-bit 4:2:0, even when the input is RGB or 4:4:4.
    return (
        "yuv420p10le"
        if any(bit in pix_fmt for bit in ("10", "12", "14", "16", "48", "64"))
        else "yuv420p"
    )


async def probe(path: Path) -> VideoInfo | ImageInfo:
    if not path.is_file():
        raise FileNotFoundError(f"Input file {path} is missing.")
    suffix = path.suffix.lower()
    image = suffix in ImageSuffixs
    if not image and suffix not in VideoSuffixs:
        raise ValueError(f"Unsupported file type: {path.suffix}")

    entries = (
        "stream=codec_type,codec_name,width,height,sample_aspect_ratio,"
        "pix_fmt,color_space,color_transfer,color_primaries"
    )
    if not image:
        entries += ",avg_frame_rate,bit_rate,duration:format=duration"
    cmd = ["ffprobe", "-v", "error", "-show_entries", entries, "-of", "json", str(path.resolve())]
    log.debug("Probing %r", str(path))
    proc = await asyncio.create_subprocess_exec(
        *cmd, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE
    )
    try:
        stdout, stderr = await proc.communicate()
    except asyncio.CancelledError:
        if proc.returncode is None:
            proc.kill()
        await proc.wait()
        raise
    if proc.returncode != 0:
        log.warning("FFprobe exited with status %s for %r", proc.returncode, str(path))
        raise ValueError(f"ffprobe failed: {stderr.decode()}")

    metadata = json.loads(stdout)
    streams = metadata["streams"]
    video = next((s for s in streams if s.get("codec_type") == "video"), {})
    fields = dict(
        path=path,
        size=path.stat().st_size,
        width=video.get("width", 0),
        height=video.get("height", 0),
        sar=video.get("sample_aspect_ratio", "N/A"),
        pix_fmt=video.get("pix_fmt", "yuv420p").lower(),
        color_space=video.get("color_space", "").lower(),
        color_transfer=video.get("color_transfer", "").lower(),
        color_primaries=video.get("color_primaries", "").lower(),
    )
    if image:
        if not video.get("width") or not video.get("height"):
            raise ValueError("Missing required image information.")
        if suffix == ".avif" and video.get("codec_name") != "av1":
            raise ValueError("Expected an AV1 image stream")
        return ImageInfo(**fields)

    duration = video.get("duration") or metadata.get("format", {}).get("duration")
    if not video.get("codec_name") or not video.get("avg_frame_rate") or not duration:
        raise ValueError("Missing required video information.")
    if video["codec_name"] not in Codec:
        raise ValueError(f"Unsupported codec: {video['codec_name']}")

    audio = next((s for s in streams if s.get("codec_type") == "audio"), None)
    audio_rate = 0
    if audio:
        rate = audio.get("bit_rate", "")
        audio_rate = int(rate) if rate and rate.isdigit() else 128000
    numerator, denominator = map(float, video["avg_frame_rate"].split("/"))
    rate = video.get("bit_rate", "")
    return VideoInfo(
        **fields,
        codec=video["codec_name"],
        frame_rate=round(numerator / denominator, 1) if denominator else 0.0,
        bit_rate=int(rate) if rate and rate.isdigit() else 0,
        duration=duration,
        audio_bit_rate=audio_rate,
    )


def sar_fix(sar: str) -> str:
    if sar in ("N/A", "1:1", "0:1", "0:0"):
        return ""
    width, height = map(float, sar.split(":"))
    return f"scale=trunc(iw*{width / height}/2)*2:trunc(ih/2)*2"


def zscale(info: VideoInfo | ImageInfo) -> str:
    video = isinstance(info, VideoInfo)
    transfer = info.color_transfer.lower()
    hdr = (
        transfer in ("smpte2084", "arib-std-b67", "smpte428")
        or "pq" in transfer
        or "hlg" in transfer
    )
    matrix = "bt2020nc" if hdr else "bt709"
    primaries = "bt2020" if hdr else "bt709"
    target = "smpte2084" if hdr else ("bt709" if video else "iec61966-2-1")
    return (
        f"zscale=matrixin={info.color_space or matrix}:transferin={info.color_transfer or target}:"
        f"primariesin={info.color_primaries or primaries}:range={'tv' if video else 'pc'}:"
        f"matrix={matrix}:transfer={target}:primaries={primaries}" + (":npl=1000" if hdr else "")
    )


def video_args(infos: list[VideoInfo], tolerance: float) -> VideoTranscodeArgs:
    first = infos[0]
    if first.codec not in Codec:
        raise ValueError(f"Unsupported codec: {first.codec}")
    estimated = max(
        1, round(sum(f.size * 8 / f.duration - f.audio_bit_rate for f in infos) / len(infos))
    )
    reported = max(f.bit_rate for f in infos)
    rate = reported if abs(reported - estimated) / estimated <= tolerance else estimated
    return VideoTranscodeArgs(
        zscale=zscale(first),
        pix_fmt=svt_format(first.pix_fmt),
        sar_fix=sar_fix(first.sar),
        video_br=round(rate * Codec[first.codec]),
        audio_br=max(f.audio_bit_rate for f in infos),
    )


def multivideo_args(infos: list[VideoInfo]) -> VideoTranscodeArgs:
    if not infos:
        raise ValueError("Select at least one video")
    if len({(f.color_space, f.color_transfer, f.color_primaries) for f in infos}) > 1:
        raise ValueError("Input files must have the same color space, transfer and primaries.")
    for key in ("width", "height", "frame_rate", "sar", "codec", "pix_fmt"):
        if any(getattr(f, key) != getattr(infos[0], key) for f in infos):
            raise ValueError(f"Input files must have the same {key}.")
    return video_args(infos, tolerance=0.15)


async def probe_task(path: Path) -> VideoTaskSpawnResponse | ImageInfoForTask:
    info = await probe(path)
    if isinstance(info, VideoInfo):
        return VideoTaskSpawnResponse(info=info, args=video_args([info], tolerance=0.13))
    return ImageInfoForTask(
        **info.model_dump(),
        output_name=path.stem,
        sar_fix=sar_fix(info.sar),
        output_pix_fmt=svt_format(info.pix_fmt),
        zscale=zscale(info),
    )


async def probe_batch(path: Path, kind: Literal["video", "image"]):
    if not path.is_dir():
        raise FileNotFoundError(f"Directory {path} does not exist or is not a directory.")

    suffixes = VideoSuffixs if kind == "video" else ImageSuffixs
    files = natsorted(
        (
            p
            for p in path.iterdir()
            if not p.name.startswith(".")
            and p.suffix.lower() in suffixes
            and not STAGING_NAME.fullmatch(p.name)
            and p.is_file()
        ),
        key=lambda file: lazy_pinyin(file.name),
    )
    semaphore = asyncio.Semaphore(3)

    async def inspect(file: Path):
        async with semaphore:
            return await probe_task(file)

    return await asyncio.gather(*(inspect(file) for file in files))
