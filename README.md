

<div align="center">
  <img src="./public/icon.png" alt="structure" width="288" />
  <br />
  <h1>SVT-AV1 UI</h1>
  <br />
  <img alt="Node Current" src="https://img.shields.io/node/v/%40rolldown%2Fplugin-babel">
  <img alt="Python Version" src="https://img.shields.io/badge/python-3.12%2B-blue">
  <img alt="GitHub License" src="https://img.shields.io/github/license/starstreammm/svtav1UI">
  <img alt="GitHub Release" src="https://img.shields.io/github/v/release/starstreammm/svtav1UI">
  <img alt="GitHub Actions Workflow Status" src="https://img.shields.io/github/actions/workflow/status/starstreammm/svtav1UI/publish-release.yml?label=Release">
  <br />
  <img alt="GitHub forks" src="https://img.shields.io/github/forks/starstreammm/svtav1UI">
	<img alt="GitHub Repo stars" src="https://img.shields.io/github/stars/starstreammm/svtav1UI">
	<img alt="GitHub Issues or Pull Requests" src="https://img.shields.io/github/issues/starstreammm/svtav1UI">
 </div>

# Introduction

## Installation

**The published AIO and manager Docker images are the only officially supported ways to deploy the manager.** Running the Python manager from source is for [testing and debugging only](#local-manager-for-testing-and-debugging-only).

The React WebUI talks to one Python manager, which coordinates Rust workers over gRPC. The manager and workers must see the same input and output storage. The WebUI and gRPC carry paths and settings, not media files.

## Official manager images

Choose **AIO** to start encoding on one host, or **manager** if all workers run separately. Both images include nginx, the WebUI, the manager and FFprobe. Both accept additional native or container workers.

| Deployment                              | Docker Hub                      | GitHub Container Registry               | Compose                                   |
| --------------------------------------- | ------------------------------- | --------------------------------------- | ----------------------------------------- |
| Manager with one built-in FFmpeg worker | `starstreammm/svtav1ui:aio`     | `ghcr.io/starstreammm/svtav1ui:aio`     | [aio.yml](docker/compose/aio.yml)         |
| Manager with separate workers           | `starstreammm/svtav1ui:manager` | `ghcr.io/starstreammm/svtav1ui:manager` | [manager.yml](docker/compose/manager.yml) |

The [worker template](docker/compose/worker.yml) runs **only** an FFmpeg worker. Its images are `starstreammm/svtav1ui:worker` and `ghcr.io/starstreammm/svtav1ui:worker`. Each worker needs its own identity volume.

Both registries use the same tags for Linux AMD64 and ARM64. `latest` aliases `aio`. To pin a release, append the full Git tag to the role, for example `manager-v5.2.0`. Prereleases receive versioned tags only. See [deployment and releases](docs/13_deployment.md) for volumes, upgrades and supported worker platforms. [Local manager runs](#local-manager-for-testing-and-debugging-only) are for testing and debugging only.

## Docker Compose

Run commands from the repository root. Set `MEDIA_DIR` on each host to the local path of the same shared storage. The default, `./media` next to each Compose file, does **not** share files across machines. All templates mount the directory at `/media`, so use paths such as `/media/film.mkv` in the WebUI.

The images use [statically built media tools](docs/15_ffmpeg.md): FFprobe on the manager, FFmpeg on the worker and both in AIO. **No image includes Whisper or inference plugins.** For transcription or local translation, [pair a native worker](#pair-a-worker) with the appropriate tools. Manager-side API translation does not require a plugin.

### One container

```sh
docker compose -f docker/compose/aio.yml up -d
```

On first start, AIO automatically pairs the local worker as **This device**. Open [the dashboard](http://127.0.0.1:38889), review the worker in **Device** and select **Save and start**. Restarts preserve its identity and any changes to its name.

### Separate manager and worker

Start the manager **instead of** AIO. They publish the same ports.

```sh
docker compose -f docker/compose/manager.yml up -d
```

On the manager host, open [the dashboard](http://127.0.0.1:38889) and select **Device → Add device**. Enter the manager address as seen from the worker container and select **Copy token**. Replace `TOKEN` below with that value. Keep the dialog open until pairing succeeds. Cancel invalidates the token.

**On another host**, enter the manager’s reachable hostname or IP, without a scheme, port or path. After pairing succeeds, press Ctrl+C to stop the foreground worker, then run the second command. The named volume keeps the identity after the temporary container exits.

```sh
docker compose -f docker/compose/worker.yml run --rm worker pair TOKEN
docker compose -f docker/compose/worker.yml up -d
```

**On the same host**, enter the Compose service name `manager` instead of `localhost` before copying the token. As above, stop the foreground worker after pairing, then start the service:

```sh
docker compose -f docker/compose/manager.yml -f docker/compose/worker.yml run --rm worker pair TOKEN
docker compose -f docker/compose/manager.yml -f docker/compose/worker.yml up -d
```

Review the worker's paths in **Device** and select **Save and start**. On subsequent starts, use only the corresponding `up -d` command.

### Network access

The Compose templates serve the WebUI and API over HTTP only at [http://127.0.0.1:38889](http://127.0.0.1:38889). There is no login. Keep the loopback binding and use an authenticated HTTPS reverse proxy for remote access.

Workers need TCP **33300** for enrollment and **33301** for authenticated connections. nginx passes TLS through to the manager, which creates its own [fleet CA](docs/12_fleet_ca.md). See [network routing](docs/13_deployment.md#network-routing).

### Manager logs

Choose **System → Manager log level**. Changes apply immediately to both the log files and `docker logs -f <container>`. Each level includes the levels above it:

- **ERROR** (default): failed jobs and service errors.
- **WARNING**: retries, interrupted jobs and rejected pairing attempts.
- **INFO**: startup, worker connections, settings changes and job milestones.
- **DEBUG**: input checks, phase progress, FFmpeg metrics, translation batches, output validation and publication.

The manager writes `logs/manager.log` next to the queue database in the data volume. It rotates at local midnight on the next log entry and keeps up to seven files including the active one. Docker manages its own log retention. Keep logs private: diagnostics can include media paths and tool errors.

### Manager data

Use one manager per database. The manager stores `queue-v9.sqlite3` and the private fleet CA `authority.pem` together in `/app/manager/data`. Compose uses `aio-data` for AIO and `manager-data` for the standalone manager. Back up the stopped manager's volume before upgrading. Keep it private and separate from shared media.

**Upgrading from v5.1.0:** Keep the same volumes. Back up the stopped services’ data, then [recreate the containers](docs/13_deployment.md#pairing-and-persistent-state) with the updated Compose templates. The new [restart policy](docs/13_deployment.md#container-shutdown) keeps services stopped after **Safe close**.

**Upgrading from a v5 prerelease:** The manager creates schema v9 from scratch. It does not patch or import prerelease databases, including RC3. Finish outstanding work, export device settings, record global settings and back up the stopped volumes. Start with a [fresh manager volume](docs/13_deployment.md#pairing-and-persistent-state), re-pair workers and restore settings. AIO also needs a fresh worker identity volume. Keep the old volumes for rollback.

## Pair a worker

Download a native worker from [GitHub Releases](https://github.com/starstreammm/svtav1UI/releases) or build it from the repository root with stable Rust and a C toolchain. No Python, protoc or model runtime is needed to build the worker. Install only the tools and optional plugins needed on that device.

```sh
cargo build --locked --release --manifest-path worker/Cargo.toml
worker/target/release/svt-worker pair -
```

1. In **Device → Add device**, check the manager address. It defaults to the browser hostname. Use a hostname or IP reachable from the worker. Select **Copy token** and paste it into the prompt from `pair -`, or use **Copy command** for an installed worker. The browser appends `@address` to the manager’s single-use token. Keep the dialog open so it can check for the worker every second and renew the token for 13 seconds. Selecting **Cancel** or opening a new pairing dialog invalidates the previous token.
2. Pairing opens **Set up device**. Click the device name in the title to edit it. Moving focus away saves the name immediately; clearing it restores the worker’s hostname. Review shared-path rules and worker-local models. The folder buttons browse the connected worker’s directories and `.bin` or `.gguf` files, not the manager’s filesystem. For MLX, select the model folder. Choose **Save and start** to accept tasks. Canceling leaves the worker paused until you complete setup under **More → Settings**.
3. For later starts, run `svt-worker` or `svt-worker run`. The manager keeps a stable worker UUID and issues a new client certificate and key on reconnect. The worker saves its identity in `svt-worker.json` beside the executable by default, or in `SVT_WORKER_DATA` when set. Use a private, writable directory and never share this file.

In **System**, set one certificate inactivity limit for all workers (1–8,760 hours, default 720). Changes apply from each worker’s last successful contact and never reactivate expired credentials. Each successful contact resets the deadline, even while dispatch is paused. If the worker misses the deadline, start it and click **Confirm** on its device card. The worker retries automatically. Approval is valid for five minutes and preserves the UUID, rules and model settings.

If the manager no longer has the worker record, the foreground worker prompts for a new one-time token. Pairing creates a new UUID, replaces the saved credentials, refreshes inventory and starts with default settings, paused. For a background worker, run `svt-worker pair TOKEN -d` in a terminal. Also pair explicitly if the manager's certificate authority changed or the underlying TLS certificate is no longer valid.

### Worker CLI

| Command                                    | Behavior                                                                                                                                                          |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `svt-worker --version`                     | Print the worker version.                                                                                                                                         |
| `svt-worker -h` or `svt-worker --help`     | Show command help.                                                                                                                                                |
| `svt-worker state`                         | Read the last known connection state, host, IP, TLS and mTLS ports, UUID, expiry and last contact without connecting.                                             |
| `svt-worker reset`                         | Stop the worker first. Review the listed files and type `yes` to delete credentials and cached state in this worker’s data directory. Any other response cancels. |
| `svt-worker run -d`                        | Start in the background using the saved host.                                                                                                                     |
| `svt-worker run --debug`                   | Show connection, input check and task progress diagnostics on stderr. Also works with `pair` and `-d`.                                                            |
| `svt-worker pair TOKEN`                    | Pair and run. Append `-d` to start in the background.                                                                                                             |
| `svt-worker pair TOKEN --port 43300,43301` | Use custom external gRPC ports: enrollment (TLS) first, control (mTLS) second. Both are saved for later use. Defaults: `33300,33301`.                             |
| `svt-worker pair -`                        | Read the same token from stdin instead of putting it in shell history or process arguments.                                                                       |

Worker logging is off unless you pass `--debug`. Workers never create log files. Background mode prints the process ID and inherits stderr only with `--debug`. The status cache (`svt-worker.state`) and process lock (`svt-worker.lock`) share the identity directory. Run only one worker per directory. The worker connects directly to the manager. Background mode leaves one worker process, with no local control server.

Reset is local only. It leaves the manager’s device record, models and media untouched. Pair again with `svt-worker pair -` to register a new device.

In **Device settings**, **Export** downloads the current settings as JSON. **Import** opens a `.json` file in the browser. Review the draft and choose **Save** to apply it. Virtual device exports omit the API key.

**Installed tools** checks automatically during setup. After setup, choose **Device → More → Settings → Check** to look for FFmpeg and whisper-cli on PATH and local LLM plugin files. **Whisper models** appears when whisper-cli is found; **Local inference** appears when a plugin is found. The result also appears under **Info → Software**. This does not run tools, load models or change task eligibility.

Install only the tools the device needs:

- **Video and photos:** FFmpeg on PATH with libsvtav1 and zscale, AAC for video and the AVIF muxer for photos. Video output is MP4. Photos use SVT-AV1 still-picture mode.
- **Generate subtitles:** FFmpeg (for mono 16 kHz audio) and whisper.cpp's `whisper-cli` on PATH. Set the ASR model and optional VAD model on the device card. Select CPU, a detected GPU backend, or NPU with an OpenVINO-enabled whisper-cli, compatible encoder and NPU runtime. Use **System → Recheck functions** after installing tools.
- **Translate subtitles:** Configure a local plugin and model on a paired worker, or choose **Add virtual device** from the **Device** menu shown when you hover over **Add device** or tap the arrow beside it. Enter a name, OpenAI-compatible base URL (including any /v1 prefix), API key and model ID. Only the manager calls the API, sending subtitle text to the provider. Choose a local worker for private inference.

The first configured LLM worker becomes the **Default worker** in **Translation**. Both **Generate Subtitles** and **Translate** preselect this worker. Choose another **LLM worker** for a batch without changing the default. Tasks assigned to an offline or paused worker wait for it to reconnect or resume. Edit a waiting task to reassign it.

### Shared paths

Enter manager-side paths in task dialogs. For example, a normal rule with find `/mnt/media/` and replace `/Volumes/Media/` maps `/mnt/media/film.mp4` to `/Volumes/Media/film.mp4`. A regular rule with find `^/mnt/([^/]+)/` and replace `/Volumes/\1/` uses Python regex syntax. Do not use slash-delimited replacements or /g flags.

The manager rewrites inputs, final output paths and staging paths at dispatch. **Longest first** chooses the longest actual matched prefix; ties use list order. **Manual** takes the first match in the displayed order. Only one rule applies. Unmatched paths stay unchanged. Model paths are local to each device and never rewritten.

Type paths directly or use the folder buttons to fill in **Manager path**, **Worker path** or **System → Hide folder prefixes**. You can edit a picked path. Hidden prefixes affect display only.

Saving a new or changed mapping requires an online worker. For a regex, the manager finds every matching folder and expands the replacement for each one. For example, `^/mnt/([^/]+)/` checks each immediate subfolder of `/mnt/`, not its files. The worker must be able to create a temporary file in each mapped folder, and the manager must read and delete each file within **3 seconds**. If any check fails or a pattern matches no folders, the settings stay unsaved. Check the paths, mounts and permissions, then retry without closing the dialog.

Before a physical worker starts, the manager reads each original input and the worker reads its mapped path. Both compute SHA-256 over only the first **3 MiB** of each file, or the whole file if smaller. Differences beyond that prefix go undetected. The dashboard shows **Checking inputs** during this step. A missing or unreadable file or a checksum mismatch sends the whole task directly to **Failed**, without automatic retries. Check the mounts and path rules before retrying. Upgrade the manager and workers together: older versions that hash entire files will report mismatches for files larger than 3 MiB. For API translations, only the manager reads the SRT.

### Inference plugins

The worker looks for plugins **beside the worker executable**, regardless of where you launch it. On macOS the filenames are `libsvt_llama.dylib` and `libsvt_mlx.dylib`. For llama.cpp on Linux use `libsvt_llama.so`, and on Windows use `svt_llama.dll`. Install only trusted libraries: the worker loads both if present and reports each usable backend to the manager. Choose one under **Device → More → Settings → Local inference**.

For a prebuilt worker, extract the matching [release archives](./docs/13_deployment.md#native-release-archives) into the directory containing the worker executable. The MLX archive contains only `libsvt_mlx.dylib` and `download-mlx-metallib.sh`. Before starting the worker, run `sh download-mlx-metallib.sh` in that directory on your Mac. It verifies the download and installs `mlx.metallib` and `MLX-LICENSE` next to the plugin without Python or Xcode.

Build either backend independently. llama.cpp needs CMake, a C++ toolchain and libclang. MLX needs Apple silicon, macOS 14+ and Swift 6.3+.

The `mlx` command downloads the precompiled shader for the build host's macOS version from Apple's [mlx-metal release on PyPI](https://pypi.org/project/mlx-metal/0.32.4/), verifies the wheel's SHA-256 and builds the plugin with SwiftPM. No Metal compiler or Python installation is needed.

```sh
./inference/build.sh llama
./inference/build.sh mlx
cp inference/plugins/* worker/target/release/
worker/target/release/svt-worker
```

Include `MLX-LICENSE` when redistributing the downloaded shader. Use a GGUF file with a chat template for llama.cpp or a local MLX model directory including tokenizer and weights for MLX. See [the versioned C ABI](./inference/svt.h) for the streaming and cancellation contract. Restart after replacing a loaded library.

## Task lifecycle

Under **Add task**, choose **Video**, **Photo** or **Translate**. You can queue tasks once a worker is set up for the requested function, even if it is offline or paused. Tasks wait until an eligible worker reconnects or resumes. **Video** opens in subtitle-only mode if Whisper is configured but no encoder is set up. In the video editor, enable **Subtitles**, choose a source language and optionally a translation language. Turn on **Generate subtitles only** to skip encoding and save subtitles beside the source video using its original name. Leave **Transcode worker** and **Whisper worker** on **Automatic** or choose a worker for each stage. Encoding and recognition enter the queue separately and can run in parallel. Translation needs the original SRT, not the finished video. Waiting, Completed and Failed each show one row per submission, with only the stages in that state. For example, Video can be completed while Subtitle is running and Translate is waiting. Hover over or click the filter icon to match any combination of Video, Photo, Subtitle and Translate tags. Select **All tasks** to reset. A linked translation stays with its waiting media stages. Once those leave Waiting, the translation appears in the separate translation queue.

New video and photo tasks load the manager’s transcode defaults. Edits and retries start with the task’s saved settings. Changes in these editors apply to the task, not the defaults. **Batch rename** previews output names for selected rows without renaming source files. See [task editors](docs/03_app_insert.md) for details.

Click a task row for full paths and worker details. On the dashboard, use the arrow next to the percentage for live progress and cancellation. Drag a waiting row to reorder it or use **Move to top**. Both waiting lists show the estimated local finish for the whole queue next to the title. A partial estimate covers only stages with known finish times. **System → Scroll to top** controls whether the list follows a task moved into first place. Completed and Failed show actual finish times. Deleting history does not delete files. Use **System → Hide folder prefixes** to shorten paths in the lists without changing worker mappings.

Audio extraction and Whisper stay on one worker. FFmpeg and CPU recognition run serially. GPU or OpenVINO NPU recognition can overlap another encode only after extraction. A local worker finishes its planned media work before loading an LLM. It then translates all ready jobs assigned to it, reusing the model before returning to media. Virtual devices and the manager API can translate whenever their SRT is ready. The manager uses [duration estimates and online scheduling](docs/14_eta_scheduling.md); a dash means no timing estimate yet.

Click **Pause** to suspend processing at the next heartbeat, or hover over it to choose **Pause after current work**. Virtual devices and workers running local LLM inference only support the latter option from the card. Click **Play** to resume.

Use **Safe close** (the power icon beside the theme switch) to stop the whole fleet. After confirmation, no new tasks start. Suspended work resumes to finish, and waiting tasks stay queued. Each worker goes offline once its current work is saved. The manager exits after all workers and manager-side translations finish. The official containers stop on clean exit; use the [updated Compose restart policy](docs/13_deployment.md#container-shutdown) to keep them stopped.

The power icon becomes **Cancel safe close**. You have at least three seconds before the first automatic stop. Canceling restores previous pause settings for workers still running. Restart workers that have already been told to exit separately (restart AIO for its built-in worker). If the header lists older workers without remote stop support, stop them manually once idle.

On a **Device** card, choose **More → Offline**. **After current work** stops new assignments and lets active tasks finish, resuming suspended work if needed. **Immediately** stops unfinished tasks, removes their temporary files and returns them to Waiting without using a retry. Both options keep pairing and settings.

To reconnect, run `svt-worker run` or `svt-worker run -d` on the worker host. Older workers support remote shutdown only with `-d`; use Ctrl+C for an older foreground worker. A container or service supervisor may restart the process automatically. Only virtual devices can be brought back with **More → Bring online**. Losing contact (12 seconds) or restarting the manager also returns unfinished tasks to Waiting.

The alarm schedules a one-time pause in local time. The scheduler skips tasks expected to overrun it. At the alarm, no new work starts. The device stays online and pauses once all running tasks finish or you cancel them. Cancel instead sends work to Failed. Failed recognition leaves the video free to finish and keeps the source for retry.

On a device with local inference, choose **Pause → Pause LLM task until…** to set, change or clear a one-time pause. **More → Settings → LLM busy time** sets a daily window in the browser’s time zone. During that window, **Pause → Resume LLM task** skips the rest of the window and clears any overlapping one-time pause. For example, resuming at 01:00 during a **22:00–07:00** window leaves the next 22:00 start intact. To restore the current window, choose **Pause → Pause LLM task until… → Use saved busy time**.

Both controls block only **new model loads**. A loaded model keeps translating ready jobs until its queue drains and it unloads. Media tasks and API providers are unaffected. Upgrade the manager and local workers together for the final check at load time.

Workers write temporary files named `svt-<lease>-<index>.part<suffix>` on shared storage. The manager checks outputs before publishing them and enforces overwrite policy. **Source deletion is on by default for video and photo jobs.** After deleting a source, the manager also removes its immediate folder if empty. To keep originals, turn off **Delete source file** in **System** or in the task editor before submitting. For combined tasks, deletion waits for both video and original subtitles to publish. Translation reads the SRT and does not need the source video.

## Local manager for testing and debugging only

Use an isolated checkout and disposable media. Stop any Compose manager on the same ports first. From the repository root, install uv and FFprobe, then start one API process in the first terminal.

```sh
uv sync --locked
uv run --locked -m manager
```

The local manager uses `manager/data/` in this checkout. Uvicorn serves the API at `http://127.0.0.1:38888/web/`. The worker listeners bind directly to TCP 33300 and 33301. Keep them on a trusted network.

To preview the UI with sample devices, waiting and running tasks, completed and failed jobs, and ETA history, use this **instead of** the normal manager command:

```sh
uv run --locked -m manager --test
```

The `--test` option refuses to start if any `queue-v*.sqlite3` file exists in `manager/data/`. Use a fresh checkout rather than deleting a real queue. The database and fleet CA live only in memory. No jobs are dispatched, no translation providers are called, and no ETA models are trained. Stopping the manager discards the in-memory state, but filesystem operations such as creating directories still affect real files.

In a second terminal, use Node.js 24 and npm to start the WebUI.

```sh
npm ci
npm run dev
```

Open [http://localhost:38889](http://localhost:38889). Vite proxies `/web` to Uvicorn. See the [developer guide](docs/00_app_overview.md) for the repository map and [API walkthrough](docs/11_api_walkthrough.md) for the task flow.
