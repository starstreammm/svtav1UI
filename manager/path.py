from pathlib import Path

from fastapi import APIRouter, HTTPException, Query, Response
from natsort import natsorted
from pypinyin import lazy_pinyin

from .const import ImageSuffixs, VideoSuffixs
from .models import ApiPath

path_router = APIRouter(prefix="/path", tags=["Path"])


@path_router.get("/home", response_model=str)
async def get_home_path():
    """
    Get the home directory path.
    """
    return str(Path.home().resolve())


def absolute_directory(path: str) -> str:
    if not path.startswith("/") or "\x00" in path or ".." in path.split("/"):
        raise HTTPException(400, "Choose an absolute directory without '..'")
    return "/" + "/".join(part for part in path.split("/") if part and part != ".")


def sorted_listing(dirs: list[str], files: list[str]) -> ApiPath:
    return ApiPath(dir=natsorted(dirs, key=lazy_pinyin), file=natsorted(files, key=lazy_pinyin))


def manager_listing(path: str, filters: str) -> ApiPath:
    extensions = {
        "video": VideoSuffixs,
        "image": ImageSuffixs,
        "model": (".bin", ".gguf"),
        "subtitle": (".srt",),
    }
    suffixes = {suffix for kind in filters.split() for suffix in extensions.get(kind, ())}
    dirs = []
    files = []
    try:
        for item in Path(path).iterdir():
            if item.name.startswith("."):
                continue
            if item.is_dir():
                dirs.append(item.name)
            elif item.suffix.lower() in suffixes and item.is_file():
                files.append(item.name)
    except OSError as error:
        raise HTTPException(400, str(error)) from error
    return sorted_listing(dirs, files)


@path_router.get("/mkdir", response_model=None)
def mkdir_path(response: Response, path: str = Query(max_length=4096)):
    response.headers["Cache-Control"] = "no-store"
    try:
        Path(absolute_directory(path)).mkdir(parents=True, exist_ok=True)
    except OSError as error:
        raise HTTPException(400, str(error)) from error
