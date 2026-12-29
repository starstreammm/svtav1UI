#!/usr/bin/env bash
# Run on the target Linux host, never in an image build.
set -euo pipefail

case "$(uname -s)-$(uname -m)" in
    Linux-x86_64) arch=amd ;;
    Linux-aarch64) arch=arm ;;
    *) echo "Expected Linux x86_64 or aarch64" >&2; exit 1 ;;
esac

output="$(cd "$(dirname "$0")/.." && pwd)/build/ffmpeg/$arch"
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
cd "$work"
prefix="$work/static"
jobs=$(nproc)

git clone --depth 1 https://gitlab.com/AOMediaCodec/SVT-AV1.git svt
git clone --depth 1 https://code.videolan.org/videolan/dav1d.git dav1d
git clone --depth 1 --recurse-submodules=graphengine --shallow-submodules \
    https://github.com/sekrit-twc/zimg.git zimg
git clone --depth 1 https://github.com/FFmpeg/FFmpeg.git ffmpeg

cmake -S svt -B svt-build -G Ninja -DCMAKE_BUILD_TYPE=Release \
    -DCMAKE_INSTALL_PREFIX="$prefix" -DCMAKE_INSTALL_LIBDIR=lib \
    -DBUILD_SHARED_LIBS=OFF -DBUILD_APPS=OFF
cmake --build svt-build --parallel "$jobs"
cmake --install svt-build

meson setup dav1d-build dav1d --prefix="$prefix" --libdir=lib \
    --buildtype=release --default-library=static -Denable_tools=false -Denable_tests=false
meson install -C dav1d-build

(
    cd zimg
    ./autogen.sh
    ./configure --prefix="$prefix" --enable-static --disable-shared
    make -j"$jobs" install
)

export PKG_CONFIG_PATH="$prefix/lib/pkgconfig"
common_flags=(
    --enable-static --disable-shared --pkg-config-flags=--static
    --extra-ldflags=-static
    --disable-autodetect --enable-zlib --enable-bzlib --enable-lzma --enable-iconv
    --disable-network --disable-hwaccels --enable-libdav1d
    --disable-programs --disable-encoders --disable-doc --disable-debug
)

mkdir ffmpeg-build ffprobe-build
(
    cd ffmpeg-build
    ../ffmpeg/configure "${common_flags[@]}" --enable-ffmpeg \
        --extra-libs="-lstdc++ -lm -lpthread" \
        --enable-libsvtav1 --enable-libzimg --enable-encoder=libsvtav1,aac
    make -j"$jobs" ffmpeg
)

(
    cd ffprobe-build
    # Keep all decoders (Opus needs swresample) and local file probing.
    ../ffmpeg/configure "${common_flags[@]}" --enable-ffprobe \
        --disable-avdevice --disable-devices --disable-avfilter --disable-filters \
        --disable-swscale --disable-muxers --disable-protocols --enable-protocol=file \
        --disable-bsfs --enable-bsf=extract_extradata \
        --enable-small --disable-asm --enable-lto \
        --extra-cflags="-ffunction-sections -fdata-sections" --extra-ldflags=-Wl,--gc-sections
    make -j"$jobs" ffprobe
)

install -d "$output"
install -s -m 755 ffmpeg-build/ffmpeg ffprobe-build/ffprobe "$output/"
