# 13 · Deployment and releases

[Contents](00_app_overview.md) · [Compose quick start](../README.md#docker-compose) · [Fleet certificates](12_fleet_ca.md) · [Inference plugins](10_inference_plugins.md)

**The [published Docker images](../README.md#official-manager-images) are the only official manager deployments.** Use [AIO](../docker/compose/aio.yml) for one host that both manages and encodes media. Use the [manager](../docker/compose/manager.yml) and [worker](../docker/compose/worker.yml) templates when you want to deploy or upgrade them independently. Either manager accepts additional native or container workers.

| Docker Hub | GitHub Container Registry | Runs | Persistent Compose volumes |
| --- | --- | --- | --- |
| `starstreammm/svtav1ui:aio` | `ghcr.io/starstreammm/svtav1ui:aio` | Manager plus one local FFmpeg worker | `aio-data`, `aio-identity` |
| `starstreammm/svtav1ui:manager` | `ghcr.io/starstreammm/svtav1ui:manager` | nginx, WebUI and Python manager with FFprobe | `manager-data` |
| `starstreammm/svtav1ui:worker` | `ghcr.io/starstreammm/svtav1ui:worker` | FFmpeg worker only, no manager | `worker-identity` |

On both registries, `latest` aliases `aio`. Running the manager from source is for [testing and debugging only](../README.md#local-manager-for-testing-and-debugging-only).

**None of the images includes Whisper, llama.cpp, MLX or model weights.** AIO can encode videos and photos on its own. To generate subtitles, pair a native worker with FFmpeg, `whisper-cli` and an ASR model. For translation, use a native worker with a matching [inference plugin](#native-release-archives) and model, or configure a provider on the manager.

## Network routing

The WebUI uses the current origin. For example, `/devices` opens a browser page, while `/web/devices` returns manager data. Opening `/` or `/dashboard` goes straight to the dashboard. A previously saved API URL has no effect.

| Client | Address on the Compose host | Inside the manager or AIO container |
| --- | --- | --- |
| Browser, HTTP | [127.0.0.1:38889](http://127.0.0.1:38889) | nginx on port 38889 |
| Worker enrollment | TCP `33300` | nginx forwards the TLS stream to `127.0.0.1:38890` |
| Worker refresh and heartbeats | TCP `33301` | nginx forwards the mTLS stream to `127.0.0.1:38891` |

[nginx](../docker/nginx.conf) serves static files and falls back to `index.html` for browser routes. It forwards `/web` and its descendants unchanged to Uvicorn at `127.0.0.1:38888` **inside the container**. Compose does not publish Uvicorn directly. Keep the API prefix when adding another proxy; stripping it causes 404s. Do not send API errors to the SPA fallback.

For [local testing and debugging only](../README.md#local-manager-for-testing-and-debugging-only), [Vite](../vite.config.ts) serves the WebUI on port 38889 and proxies the same `/web` paths. The local manager binds the two public gRPC ports directly. The manager and AIO images set `SVT_BEHIND_NGINX=1` to move those listeners to loopback. Do not expose the internal ports or terminate gRPC TLS at the proxy: the manager needs the original worker certificate.

The WebUI and API use HTTP only and have no login. Keep port 38889 on loopback and use an authenticated HTTPS reverse proxy for remote administration. Limit the two [fleet ports](12_fleet_ca.md) to your worker network.

## Container logs

In both manager images, [Supervisor](../docker/manager.ini) forwards the manager's stdout to Docker. Use `docker compose -f docker/compose/aio.yml logs -f aio` or `docker compose -f docker/compose/manager.yml logs -f manager`. The [manager log level](../README.md#manager-logs) also controls the daily files in `/app/manager/data/logs/`. nginx and Uvicorn access logs are disabled; nginx still writes warnings and errors to stderr.

## AIO CPU scheduling

In AIO, [Supervisor](../docker/aio.ini) starts the local worker with `nice -n 19`. FFmpeg inherits this lower CPU priority. The manager and nginx keep their normal priority, so Linux favors them during CPU contention. This leaves idle CPU time available for transcoding and requires no extra container privileges.

## Container shutdown

**Safe close** in the WebUI drains the fleet before shutting down Uvicorn. The manager then signals its Supervisor parent to stop nginx and exit, which also ends `tini`. AIO does not restart its local worker on a clean exit. In the separate worker image, `tini` exits with the worker.

Use `restart: on-failure` for all three services. Recreate existing containers with the updated templates: `unless-stopped` and `always` can restart a container immediately after a clean in-app shutdown. With `on-failure`, services also need to be started explicitly after a Docker daemon restart.

In the manager and AIO images, `tini` runs as PID 1 and forwards Docker's `SIGTERM` to foreground [supervisord](../docker/supervisord.conf). In AIO, Supervisor first sends `SIGINT` to the [local worker and its subprocesses](../docker/aio.ini). It then sends `SIGTERM` to the [Python manager](../docker/manager.ini) and `SIGQUIT` to the nginx master so both can shut down together.

## Pairing and persistent state

- **AIO** uses a [first-run script](../docker/aio-worker.sh) that waits for the local manager, requests an invitation with `curl` and reads the response with `jq`. It appends `@127.0.0.1`, sends the token to the worker on stdin and refreshes the invitation every second until enrollment. The worker appears as **This device**. Check its paths in **Device** and select **Save and start**. Later starts reuse `svt-worker.json` and preserve any alias changes.
- **Separate worker:** [Pair once](../README.md#separate-manager-and-worker) before starting the background service. Enter a hostname or IP reachable from the worker container in **Device → Add device**. If the manager publishes different host ports, append `--port TLS,MTLS` to the pairing command, for example `--port 43300,43301`. In a shared Compose network use `manager`, not `127.0.0.1`, which points to the worker itself.
- **Shared storage:** Set `MEDIA_DIR` to the same underlying storage on each host. The templates use `/media` everywhere. If a native worker sees a different mount point, configure a [path rule](../README.md#shared-paths). Model paths remain local to the worker.

Manager volumes mount at `/app/manager/data` and contain the database and fleet CA. Worker volumes mount at `/var/lib/svt-worker` via `SVT_WORKER_DATA`. Never share an identity volume between workers. Reuse the same Compose project and volumes only for compatible upgrades. AIO and the standalone manager use different volumes; switching templates does not transfer state.

**Upgrading to v5.1.0 from a prerelease (including RC3):** Finish outstanding work, export device settings and record global settings and provider credentials securely. Back up the stopped manager and worker volumes. Use a new manager volume and, for AIO, a new worker identity volume. Pair workers again and restore settings. No history, credentials or settings are imported. Keep the old volumes for rollback.

**Recreating a compatible v9 installation:** Pause each worker, let current tasks and manager-side translations finish and back up the stopped manager's data volume. Keep the database and CA together. Pull and recreate the service with the same template, for example:

```sh
docker compose -f docker/compose/aio.yml pull
docker compose -f docker/compose/aio.yml up -d
```

Use matching manager and worker releases. The [SQLite initializer](06_manager_queue.md#state-and-storage) creates the entire schema and seeds the UID sequence in one transaction **only on an empty database**. Schema v9 is the baseline for in-place upgrades. A database already at the current version needs no patch.

## Native release archives

The [GitHub release workflow](../.github/workflows/publish-release.yml) names the WebUI archive `webui_<version>.tar.gz` and worker and inference archives `<type>_<platform>_<version>.tar.gz`. The version is the full Git tag, including any leading `v` and prerelease suffix. For example, `webui_v5.0.0-rc1.tar.gz` and `worker_linux-amd64_v5.0.0-rc1.tar.gz` belong to the same release.

There is no manager archive. The WebUI archive contains only the static client. Deploy the manager with the `manager` or `aio` image.

| Type | Platform | Extract to |
| --- | --- | --- |
| `webui` | No platform suffix | `build/client/` when assembling a manager image. The archive contains no API server. |
| `worker` | `linux-amd64`, `linux-arm64`, `macos-arm64`, `windows-amd64` | A private writable directory. Install the [media tools](../README.md#worker-cli) separately. |
| `inference-llama` | Same four platforms as the worker | Beside the worker executable. |
| `inference-mlx` | `macos-arm64` only | Beside the worker executable. Install the Metal shader before starting the worker. |

The MLX archive contains only `libsvt_mlx.dylib` and [download-mlx-metallib.sh](../inference/download-mlx-metallib.sh). Run `sh download-mlx-metallib.sh` in the directory containing the worker executable on the target Mac to install the matching `mlx.metallib` and `MLX-LICENSE`.

## Build images locally

These steps reproduce the image build for testing and debugging. Use the published images for deployment.

The [root Dockerfile](../Dockerfile) copies prebuilt WebUI, worker and [static media tools](15_ffmpeg.md). Keep the repository root as the build context; [.dockerignore](../.dockerignore) limits what is sent to the builder.

- **Worker** uses the distroless Debian 13 C/C++ runtime for the native glibc worker, static FFmpeg and `tini`. There is no shell or package manager. Pass worker arguments directly, as in the [pairing instructions](../README.md#separate-manager-and-worker).
- **Manager and AIO** share a Python 3.14.10 slim-trixie base. Supervisor and the manager use the same interpreter. A build stage installs hash-checked dependencies from [uv.lock](../uv.lock), including the Docker-only Supervisor group. The images omit uv, bundled dependency test directories and CatBoost's plotting packages (Graphviz, Matplotlib and Plotly). [ETA training and prediction](14_eta_scheduling.md) retain the CatBoost manylinux wheel, libgomp, NumPy, pandas and SciPy.
- **AIO** adds the same native worker and FFmpeg, plus `curl` and `jq` for automatic pairing.

Run the following from the repository root on Linux with Node.js 24, npm, Rust via rustup, a C toolchain and Docker Buildx. The example builds for the current Linux host, not a cross-compiled target.

```sh
# Manager and AIO need build/client/.
npm ci
npm run build

# Install the host build dependencies in guide 15 first.
bash docker/build-ffmpeg.sh

# Worker and AIO need a native glibc executable for the requested architecture.
case "$(uname -m)" in
    x86_64) arch=amd64 ;;
    aarch64) arch=arm64 ;;
    *) echo "Expected Linux x86_64 or aarch64" >&2; exit 1 ;;
esac
cargo build --locked --release --manifest-path worker/Cargo.toml
mkdir -p "build/worker/$arch"
cp "worker/target/release/svt-worker" "build/worker/$arch/"

for role in manager worker aio; do
    docker buildx build --load --platform "linux/$arch" --target "$role" \
        --tag "svtav1ui:$role" .
done
```

The templates reference published images. To use the local builds, change the corresponding `image:` value to `svtav1ui:manager`, `svtav1ui:worker` or `svtav1ui:aio`.

## Publishing tags

Before tagging, replace [RELEASE_NOTES.md](RELEASE_NOTES.md) with a brief summary of changes since the previous release tag, including any upgrade steps. Commit the notes with the release. The workflow uses the file from the tagged commit as the GitHub release description instead of generating notes from pull requests.

The `macos-arm64` jobs require a registered runner with the `self-hosted`, `macOS` and `ARM64` labels. Start it on an Apple silicon Mac with the [inference build prerequisites](../README.md#inference-plugins) and `zstd` for cross-platform cache sharing. Only push trusted revisions: plugin builds can run on the Mac on pushes to `main` as well as releases. Linux and Windows jobs use GitHub-hosted runners.

The [llama.cpp](../.github/workflows/build-llama.yml) and [MLX](../.github/workflows/build-mlx.yml) workflows cache unversioned archives per platform. Pushes to `main` rebuild the affected backend when its source directory or workflow changes. Changes to the shared build script, ABI header or cache action affect both; the shader downloader affects only MLX. To force a refresh, run the corresponding workflow on `main` with **revision** blank. For llama.cpp, choose one platform or **all**.

A Git tag push starts **Publish release archives and Docker images**. It builds the WebUI and workers and checks the plugin and [FFmpeg caches](15_ffmpeg.md#github-actions-cache) against the tagged sources. For each miss it dispatches the corresponding build on the default branch with the tagged commit and waits for it to finish. It adds the tag to the plugin archive names without recompiling cached plugins.

The publish job collects the release archives from temporary Actions artifacts, extracts the Linux workers and restores the cached media tools. It builds all three multi-platform images for `linux/amd64` and `linux/arm64`, creates the GitHub release, then copies the images to both `docker.io/starstreammm/svtav1ui` and `ghcr.io/starstreammm/svtav1ui`. After successful publication, cleanup removes that run's temporary artifacts but keeps the caches for later tags. Failed runs retain their inputs for retries.

| Git tag example | Versioned tags published on both registries | Moving tags updated |
| --- | --- | --- |
| `v5.2.0` | `manager-v5.2.0`, `worker-v5.2.0`, `aio-v5.2.0` | `manager`, `worker`, `aio` and `latest` (AIO) |
| `v5.0.1-rc1` | `manager-v5.0.1-rc1`, `worker-v5.0.1-rc1`, `aio-v5.0.1-rc1` | None |
| `v5.0.1-beta2` | `manager-v5.0.1-beta2`, `worker-v5.0.1-beta2`, `aio-v5.0.1-beta2` | None |

Prereleases still receive GitHub release assets but do not become the latest release. The workflow also treats tags containing `-alpha`, `-dev`, `-pre` or `prerelease` as prereleases, ignoring case. Stable pushes update aliases in publication order, not by comparing semantic versions.

Publishing uses the repository secrets `DOCKER_USERNAME` and `DOCKER_PASSWORD` for Docker Hub. The publish job uses `GITHUB_TOKEN` with `contents: write` for releases and `packages: write` for GHCR.
