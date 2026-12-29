#!/bin/sh
# Build one optional backend. The worker itself never links to these packages.
set -eu
cd "$(dirname "$0")"
mkdir -p plugins
case "${1:-}" in
    llama)
        cargo build --manifest-path llama/Cargo.toml --release --locked
        case "$(uname -s)" in
            Darwin) library=libsvt_llama.dylib ;;
            Linux) library=libsvt_llama.so ;;
            *) library=svt_llama.dll ;;
        esac
        cp "llama/target/release/$library" plugins/
        ;;
    mlx)
        (cd plugins && sh ../download-mlx-metallib.sh)
        swift package --package-path mlx --disable-automatic-resolution resolve

        # Swift Build compiles .metal sources, but we ship the precompiled shader.
        generated=mlx/.build/checkouts/mlx-swift/Source/Cmlx/mlx-generated
        tmp=$(mktemp -d mlx/.build/shaders.XXXXXXXX)
        trap 'if [ -d "$tmp/metal" ]; then mv "$tmp/metal" "$generated/"; fi; rmdir "$tmp"' EXIT
        trap 'exit 1' HUP INT TERM
        mv "$generated/metal" "$tmp/"

        swift build --package-path mlx -c release --product svt_mlx --disable-automatic-resolution
        bin_path=$(swift build --package-path mlx -c release --show-bin-path)
        cp "$bin_path/libsvt_mlx.dylib" plugins/
        ;;
    *)
        echo "Usage: $0 llama|mlx" >&2
        exit 2
        ;;
esac
