import json
import os
import re
import stat
from pathlib import Path
from time import monotonic
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Query, Response
from natsort import natsorted
from pypinyin import lazy_pinyin

from .const import STAGING_NAME, ImageSuffixs, VideoSuffixs
from .models import ApiPath, Rule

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


def mapping_folders(rule: Rule, deadline: float):
    if rule.mode == "normal":
        folder = Path(absolute_directory(rule.find))
        if not folder.is_dir():
            raise ValueError(f"Manager folder not found: {folder}")
        if rule.find.endswith("/") and not rule.replace.endswith(("/", "\\")):
            raise ValueError(f"Add a trailing separator to the worker path for {folder}")
        yield folder, rule.replace
        return

    pattern = re.compile(rule.find)
    # Walk from literal directory roots, not from the entire manager filesystem.
    pending = []
    for branch in re.split(r"\|(?=\^?/)", rule.find):
        source = branch.removeprefix("^").removesuffix("$")
        literal = re.split(r"[.\\^$*+?{}\[\]()|]", source, 1)[0]
        root = literal if literal == source else literal.rpartition("/")[0] or "/"
        # Stop at the last possible component for patterns such as ^/mnt/([^/]+)/.
        shape = source.replace("[^/]", "x").removesuffix("/")
        shape = re.sub(r"\[[a-zA-Z0-9_-]+\]|\\[dw]", "x", shape)
        depth = None if re.search(r"[.\\\[\]{}]|[)/][*+]", shape) else shape.count("/")
        if root == "/" and depth != 1:
            raise ValueError(
                "Start the pattern with a fixed manager folder, for example ^/mnt/"
            )
        base = Path(absolute_directory(root))
        if base.is_dir():
            pending.append((base, depth))
    matched = set()
    while pending:
        if monotonic() >= deadline:
            raise TimeoutError("Mapping search timed out")
        folder, depth = pending.pop()
        name = str(folder)
        match = pattern.fullmatch(name) or pattern.fullmatch(name.rstrip("/") + "/")
        if match and folder not in matched:
            matched.add(folder)
            yield folder, match.expand(rule.replace)
        if depth is not None and len(folder.parts) > depth:
            continue
        with os.scandir(folder) as entries:
            for entry in entries:
                if monotonic() >= deadline:
                    raise TimeoutError("Mapping search timed out")
                if entry.is_dir(follow_symlinks=False):
                    pending.append((Path(entry.path), depth))


def mapping_challenges(rules: list[Rule], deadline: float) -> dict[Path, str]:
    challenges = {}
    size = 0
    for rule in rules:
        count = len(challenges)
        for folder, mapped in mapping_folders(rule, deadline):
            if not mapped:
                raise ValueError(f"Missing worker folder for {folder}")
            path = folder / f".svt-map-{uuid4().hex}"
            challenges[path] = (
                mapped + ("" if mapped.endswith(("/", "\\")) else "/") + path.name
            )
            # Leave room for the rest of the heartbeat in the 4 MiB gRPC message.
            size += len(json.dumps(challenges[path])) + 2
            if size > 3 * 1024 * 1024:
                raise ValueError("Too many matching folders. Use a more specific mapping.")
        if len(challenges) == count:
            raise ValueError(f"No manager folders match {rule.find}")
    return challenges


def verify_challenge(path: Path, token: bytes) -> bool:
    try:
        info = path.lstat()
    except FileNotFoundError:
        return False
    if not stat.S_ISREG(info.st_mode):
        raise ValueError(f"Invalid challenge file in {path.parent}")
    with path.open("rb", buffering=0) as stream:
        if (
            not os.path.samestat(info, os.fstat(stream.fileno()))
            or stream.read(len(token) + 1) != token
        ):
            raise ValueError(f"Incorrect challenge file in {path.parent}")
    if not os.path.samestat(info, path.lstat()):
        raise ValueError(f"Challenge file changed in {path.parent}")
    path.unlink()
    return True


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
            elif (
                item.suffix.lower() in suffixes
                and not STAGING_NAME.fullmatch(item.name)
                and item.is_file()
            ):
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
