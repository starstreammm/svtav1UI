# SVT-AV1 UI v5 · Developer guide

The WebUI submits paths and settings to a Python manager. The manager owns the queue and publishes results. Rust workers request jobs and write temporary files to shared storage.

Deploy the manager with one of the [official Docker images](../README.md#official-manager-images). Use the [local manager and Vite](../README.md#local-manager-for-testing-and-debugging-only) only for testing and debugging. Follow the [API walkthrough](11_api_walkthrough.md) to trace one job.

## Find a reference

| Guide | What to look up |
| --- | --- |
| [01 · WebUI core](01_app_core.md) | React entry points, hooks, API client, storage, components and TypeScript models. |
| [02 · WebUI routes](02_app_routes.md) | Browser URLs, page actions, device management, history, queue sorting and settings. |
| [03 · Task editors](03_app_insert.md) | Selection, probing, renaming, editing, retrying and submitting each kind of work. |
| [04 · Manager HTTP API](04_manager_http.md) | Methods, literal paths, query parameters, request bodies, responses, errors and Python handlers. |
| [05 · Models and probes](05_manager_models.md) | Data fields, defaults, constraints, path rules, FFprobe and suggested encoding arguments. |
| [06 · Queue and publication](06_manager_queue.md) | SQLite tables, scheduling, retries, output checks, chained jobs and provider translation. |
| [07 · Fleet gRPC protocol](07_fleet_protocol.md) | Enrollment, authentication, JSON envelopes, capability reports, assignments and server methods. |
| [08 · Worker runtime](08_worker_runtime.md) | CLI, process ownership, credentials, heartbeat loop and hardware discovery. |
| [09 · Worker media](09_worker_media.md) | FFmpeg filters, encoding, transcription, progress and failure reporting. |
| [10 · Inference plugins](10_inference_plugins.md) | Local SRT translation, dynamic library discovery, C ABI, llama.cpp and MLX implementations. |
| [11 · API walkthrough](11_api_walkthrough.md) | Follow a complete video request, heartbeat and subtitle chain, with example JSON and recovery steps. |
| [12 · Certificate authority flow](12_fleet_ca.md) | Trace server and worker trust, pairing, mTLS, renewal, expiry and revocation. |
| [13 · Deployment and releases](13_deployment.md) | Choose a Compose template, map ports and volumes, install native archives, build images and publish tags. |
| [14 · ETA and scheduling](14_eta_scheduling.md) | Model inputs, fitting, calibration, cold starts, runtime updates and dispatch. |
| [15 · Static FFmpeg](15_ffmpeg.md) | Native Linux builds, codec and filter settings, artifact layout and image contents. |

## Processes and trust boundaries

```text
Browser ──▶ nginx :38889 ── /web/* ──▶ Python manager :38888
                                            ├── SQLite and self-signed fleet CA
                                            ├── Optional translation provider
                                            └── Shared media: probe and publish
Rust workers ── TLS :33300 (enroll) ──▶ nginx ──▶ Fleet :38890
             └─ mTLS :33301 (refresh, heartbeat) ──▶ nginx ──▶ Fleet :38891
```

The browser sends paths and options, not file uploads. Workers initiate connections; the manager returns at most one assignment per heartbeat. Workers read inputs and write staging files on shared storage. The manager must see those same files, even if the mount prefixes differ. The optional remote translation path sends **subtitle text** to the configured provider from the manager.

Open the [Compose dashboard](http://127.0.0.1:38889) on the manager host. The [network routing table](13_deployment.md#network-routing) distinguishes host ports from container listeners. The HTTP API has no login and can create directories, change settings, approve credentials and schedule file operations. Keep it private; CORS limits browser origins, not access by arbitrary clients. Do not publish the manager data directory or copy a worker identity to another machine.

## Repository map

See [AGENTS.md](../AGENTS.md) for contribution rules, data safety and the contracts shared by these components.

| Location | Ownership and entry points |
| --- | --- |
| [app/](../app/) | React Router SPA. [root.tsx](../app/root.tsx) installs providers; [routes.ts](../app/routes.ts) maps URLs to [routes/](../app/routes/). [components/](../app/components/) and [hooks/](../app/hooks/) share UI and data access. [insert/](../app/insert/) builds tasks; [models/](../app/models/) defines client shapes. |
| [manager/](../manager/) | [__main__.py](../manager/__main__.py) launches Uvicorn. [app.py](../manager/app.py) wires FastAPI, [queue.py](../manager/queue.py) and [fleet.py](../manager/fleet.py) into one process. [storage.py](../manager/storage.py) initializes the queue; [path.py](../manager/path.py) and [probe.py](../manager/probe.py) inspect inputs; [translation.py](../manager/translation.py) calls API providers; [scheduler.py](../manager/scheduler.py) uses estimates from [eta.py](../manager/eta.py). [debug.py](../manager/debug.py) seeds disposable local sessions. |
| [fleet.proto](../fleet.proto) | Shared service names and envelope. The [Rust client](../worker/src/identity.rs) uses Tonic unary calls; Python registers generic handlers. Neither requires generated bindings. [models.py](../manager/models.py) validates decoded JSON. |
| [worker/](../worker/) | Rust executable. [main.rs](../worker/src/main.rs) coordinates [identity.rs](../worker/src/identity.rs), [device.rs](../worker/src/device.rs), [media.rs](../worker/src/media.rs), [translation.rs](../worker/src/translation.rs) and platform-specific child suspension in [suspend.rs](../worker/src/suspend.rs). Dependencies: [Cargo.toml](../worker/Cargo.toml). |
| [inference/](../inference/) | [Rust host](../inference/src/lib.rs), [C contract](../inference/svt.h) and separately built [llama.cpp](../inference/llama/) and [MLX](../inference/mlx/) plugins. |
| [public/](../public/) and frontend configuration | Static assets; [package.json](../package.json) defines scripts, [react-router.config.ts](../react-router.config.ts) disables SSR, [vite.config.ts](../vite.config.ts) configures development serving and restricted file patterns, and [tsconfig.json](../tsconfig.json) configures TypeScript and the `~/` alias for `app/`. |
| [docker/](../docker/), [publish-release.yml](../.github/workflows/publish-release.yml) | The [Dockerfile](../Dockerfile) builds the images used by the [three Compose templates](../docker/compose/). [Supervisor](../docker/supervisord.conf) manages the Python manager, [nginx](../docker/nginx.conf) and, in AIO, the local worker. Tagged builds publish native archives separately from the images. |

## Trace a task

1. **Inspect.** The editor requests manager-side metadata. FFprobe supplies source facts; the manager derives suggested output options. Probing does not enqueue work.
2. **Submit.** The client sends a typed body with manager paths. The manager validates files and output conflicts, then stores a waiting row with an integer `uid`. Priority and drag-and-drop change queue order.
3. **Claim.** The manager uses [online finish-time scheduling](14_eta_scheduling.md) with queue order for ties. A random `lease` identifies this attempt, not the worker or the task. GPU/NPU recognition after audio extraction can overlap one video or photo job on the same device.
4. **Check and execute.** The manager withholds a physical worker's assignment until both sides report matching [input checksums](07_fleet_protocol.md#input-checks). The worker reports progress and writes only to staging targets. A completed report triggers manager-side validation, not immediate publication.
5. **Publish or retry.** The manager validates outputs, renames them to final paths and saves history. Video and recognition can run concurrently on different workers. Translation starts only after SRT publication. Shared source cleanup waits for both media jobs. A failed attempt either returns to waiting or enters failed history.

## Which identifier do I need?

| Identifier | Lifetime and use |
| --- | --- |
| Device UUID | Stable across ordinary renewals. Used by device HTTP routes and pinned task stages. Only physical workers have a client certificate with this UUID. It is not a credential. |
| Pairing token | One in-memory invitation, single use, renewed every second while pairing. Expires after 13 seconds without renewal. The browser appends `@address` to the secret and public CA token. |
| Client certificate and private key | Authenticate a worker. Rotated on reconnect; subject to an inactivity limit and TLS validity. |
| Task `uid` | SQLite row ID used to edit, reorder, cancel or remove work. A downstream task has its own ID. |
| Attempt `lease` | Binds a running assignment, progress, cancellation and staging names. Changes on retry. |

## State boundaries

- Browser storage holds UI preferences, not the authoritative queue.
- The manager stores `queue-v9.sqlite3` and `authority.pem` in the volume mounted at `/app/manager/data`. Keep them private and back them up together. Invitations and active background tasks are in memory.
- Each worker owns its credentials and status files beside the executable or in `SVT_WORKER_DATA`. Model locations are worker-local. Only shared media paths use mapping rules.
- The media share holds inputs, staging files and published outputs. Removing a history record does not remove a published file.

Next: [WebUI core](01_app_core.md) · [API walkthrough](11_api_walkthrough.md)
