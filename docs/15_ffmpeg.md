# 15 · Static FFmpeg builds

[Contents](00_app_overview.md) · [Deployment](13_deployment.md) · [Worker media](09_worker_media.md)

The [FFmpeg workflow](../.github/workflows/build-ffmpeg.yml) runs [build-ffmpeg.sh](../docker/build-ffmpeg.sh) directly on `ubuntu-latest` (x86-64) and `ubuntu-26.04-arm` (AArch64). Each host compiles for its own CPU architecture. Neither Docker nor QEMU is involved in compilation.

## GitHub Actions cache

The [release workflow](../.github/workflows/publish-release.yml) looks up FFmpeg and FFprobe by Linux architecture and the hash of the tagged build script. On a miss it dispatches the FFmpeg workflow on the default branch with the tagged commit, then waits for the missing architecture(s) to finish. This makes the results reusable across tags, which cannot read one another's [tag-scoped caches](https://docs.github.com/en/actions/reference/workflows-and-actions/dependency-caching#restrictions-for-accessing-a-cache).

To refresh upstream sources without publishing a release, open **Actions → Build static FFmpeg and FFprobe for Linux → Run workflow** on the default branch. Leave the revision blank and select **both** (the default) or one architecture. Manual runs always recompile. Each build saves a new cache key because GitHub caches are immutable. Releases use the newest matching entry; older entries expire normally.

## Build on Ubuntu 26.04

Run from the repository root, after the WebUI build if building both. The script needs no root privileges. It shallow-clones the latest commit on each upstream default branch, builds in a temporary directory and installs only the stripped executables. Versions are not pinned, so separate runs can use different revisions.

```sh
sudo apt-get update
sudo apt-get install -y --no-install-recommends \
    build-essential cmake meson ninja-build nasm pkg-config \
    autoconf automake libtool git ca-certificates \
    zlib1g-dev libbz2-dev liblzma-dev
bash docker/build-ffmpeg.sh
```

One run writes either `build/ffmpeg/amd/` or `build/ffmpeg/arm/`. The publish job restores both directories from Actions cache. These four files are Docker build inputs only, not workflow artifacts or GitHub Release assets:

```text
amd/ffmpeg
amd/ffprobe
arm/ffmpeg
arm/ffprobe
```

The [Dockerfile](../Dockerfile) maps `TARGETARCH=amd64` to `amd/` and `arm64` to `arm/`. No FFmpeg packages, shared media libraries or build tools are needed in the runtime images.

| Image | Media executables in `/usr/local/bin` | Exposed TCP ports | State volumes |
| --- | --- | --- | --- |
| Manager | `ffprobe` | 38889, 33300, 33301 | `/app/manager/data` |
| Worker | `ffmpeg` | None; the worker connects out | `/var/lib/svt-worker` |
| AIO | `ffprobe`, `ffmpeg` | Same as manager | Both state paths |

The [manager](../manager/probe.py) probes inputs and staged outputs. The [worker](../worker/src/media.rs) uses the supplied metadata and runs FFmpeg. This division also applies inside AIO. Docker's `EXPOSE` describes listeners; [Compose](../docker/compose/) publishes ports and bind-mounts the user's `MEDIA_DIR` at `/media`. The images do not declare a volume for media.

## Build configuration

The script builds static [SVT-AV1](https://gitlab.com/AOMediaCodec/SVT-AV1) with CMake, [dav1d](https://code.videolan.org/videolan/dav1d) with Meson and [zimg](https://github.com/sekrit-twc/zimg) with Autotools. Their pkg-config files live in a private prefix. Two separate build directories use the same [FFmpeg source](https://github.com/FFmpeg/FFmpeg).

Both executables link statically and retain the built-in software decoders, dav1d for AV1, demuxers and parsers. Both enable zlib, bzip2, LZMA and iconv explicitly. Neither uses network protocols, hardware acceleration or automatic library detection.

### Worker: FFmpeg

- **Encoding:** Only `libsvtav1` (MP4 video and AVIF still pictures) and native `aac` are enabled. Docker workers do not run Whisper.
- **Filters:** Keep the default software filters and add zimg for `zscale`. The worker uses `scale`, `pad`, `transpose`, `hflip`, `vflip`, `setsar`, `format`, `aformat`, `aresample`, `anullsrc` and `concat`. The [inventory benchmark](14_eta_scheduling.md) also uses the lavfi input, `testsrc2` and the null muxer.
- **Defaults:** SIMD, runtime CPU detection, muxers and bitstream filters retain upstream defaults subject to the enabled dependencies. Local files and progress pipes remain available.

### Manager: FFprobe

FFprobe reads local files only. It omits encoders, muxers, devices, filter graphs, video scaling, SVT-AV1 and zimg. It keeps audio resampling for the Opus decoder and enables only the bitstream filters required by selected components or for extracting stream headers. To reduce size, this build disables FFmpeg assembly optimizations and uses size optimization, link-time optimization and linker garbage collection.
