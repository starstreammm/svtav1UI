#!/bin/sh
# Install the precompiled MLX shader for this Mac in the current directory.
set -eu

if [ "$(uname -s)-$(uname -m)" != Darwin-arm64 ]; then
    echo "The MLX download requires Apple silicon and macOS 14 or later." >&2
    exit 1
fi

# mlx-swift 0.33.0 embeds native MLX 0.32.4. The macOS 26 wheel
# targets 26.2 despite its 26_0 filename.
case "$(sw_vers -productVersion)" in
    14.*)
        target=14
        path=77/24/7e5b7ed5d28abacab4577c7a8dd1fca6e9058504f5f95ae4333c09420e2e
        wheel_sha256=8019b2db622599267d66cc168b2f0dbf5af929790a6c3b3913e00eabc42a7947
        metallib_sha256=d70ab213d4cfa9f2673e4db2c2a4474c86ad9cc7674564bec4dd4ac9409da675
        ;;
    15.*|26.0|26.0.*|26.1|26.1.*)
        target=15
        path=54/8c/9754dd6c4db485037f59cc8be6495738e14cdeb8bf19d5bddb5e96da890f
        wheel_sha256=9f0a3cc26d89724434d9684932fc6f3e4e83669d2a895d858ed2c8a55eb84e8b
        metallib_sha256=f36b01c44dd5f2d9020deb1ac6ad53dc085de81af19396694c5963ef3a12137f
        ;;
    26.*|2[7-9].*|[3-9][0-9].*)
        target=26
        path=2a/d6/4340ed6e184f71693d7f531c9ae55d677451351245760d71f8dd714dcbe5
        wheel_sha256=514df92d41a286895d2564b4b18f4da45096bd7a4a0c47e1042f345ad5a7f936
        metallib_sha256=c6d7a3facb83568f6e4cb2cf4a8c736ee29302571a48343cb9a3a4d1cd3e3893
        ;;
    *)
        echo "Unsupported macOS version for MLX." >&2
        exit 1
        ;;
esac

if [ -f ./mlx.metallib ]; then
    if actual=$(shasum -a 256 ./mlx.metallib) && [ "${actual%% *}" = "$metallib_sha256" ]; then
        echo "./mlx.metallib matches SHA-256 $metallib_sha256; skipping download."
        exit 0
    fi
    echo "Could not verify ./mlx.metallib; downloading a replacement."
fi

tmp=$(mktemp -d ./.mlx.XXXXXXXX)
trap 'rm -rf "$tmp"' EXIT
trap 'exit 1' HUP INT TERM
wheel=mlx_metal-0.32.4-py3-none-macosx_${target}_0_arm64.whl
curl -fSL --retry 3 "https://files.pythonhosted.org/packages/$path/$wheel" -o "$tmp/$wheel"
printf '%s  %s\n' "$wheel_sha256" "$tmp/$wheel" | shasum -a 256 -c -
unzip -p "$tmp/$wheel" mlx/lib/mlx.metallib > "$tmp/mlx.metallib"
unzip -p "$tmp/$wheel" '*/LICENSE' > "$tmp/MLX-LICENSE"
mv -f "$tmp/MLX-LICENSE" "$tmp/mlx.metallib" .
echo "Installed mlx.metallib and MLX-LICENSE in $PWD"
