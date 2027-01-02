# 06 · Queue, publication and provider translation

[Contents](00_app_overview.md) · [HTTP API](04_manager_http.md) · [Fleet](07_fleet_protocol.md)

[queue.py](../manager/queue.py) serializes SQLite mutations on one asyncio event loop. Use **one manager per database**. A UID identifies the job across automatic retries. A lease identifies just one assignment; progress, cancellation and staging must use the current lease.

## State and storage

The [official manager images](../README.md#official-manager-images) mount private data at `/app/manager/data`. A normal [local test run](../README.md#local-manager-for-testing-and-debugging-only) uses `manager/data/` in the checkout. Keep the queue and fleet CA together and separate from worker storage. The `--test` option refuses any existing `queue-v*.sqlite3` file and uses an in-memory database and CA.

[storage.py](../manager/storage.py) enables foreign keys on each connection. Initialization depends on the database contents:

- **Empty database or debug session:** one transaction creates the current schema, seeds the UID counter at zero and sets SQLite `user_version`. [manager/sql/](../manager/sql/) numbers files in creation order, one per table including its indexes, followed by the [waiting view](../manager/sql/10_waiting_view.sql). Keep the columns in [waiting_media](../manager/sql/05_waiting_media_table.sql) and [waiting_llm](../manager/sql/06_waiting_llm_table.sql) in the same order for `UNION ALL`.
- **Current schema (v9):** no DDL or reseeding. The manager clears heartbeat freshness and [Queue](../manager/queue.py) recovers interrupted leases.
- **Incompatible volume:** startup refuses other versioned queue files, schemas older than v9 and schemas newer than the manager supports.

For each schema upgrade after v9, update the fresh schema files and `SCHEMA_FILES` as needed, increment `SCHEMA_VERSION` and add one patch file (for example, `09_to_10_patch.sql` for v9 → v10). Keep the filename `queue-v9.sqlite3` fixed. Python applies all required patches in version order and updates `user_version` in one transaction. Do not put transaction control or version updates in the SQL files.

See [upgrades](13_deployment.md#pairing-and-persistent-state) before changing schema versions.

| Table | Responsibility |
| --- | --- |
| `waiting_media` | Explicit type, payload, sort and priority, retry/error history, ETA, per-worker plans and optional parent UID. |
| `waiting_llm` | Separate translation queue with provider routing, estimates and optional parent UID. |
| `sequence` | Allocates UIDs across both tables. The read-only `waiting` view combines them. |
| `jobs` | Running lease, immutable assignment, current phase/progress, or failed/completed user history. Worker name and dispatch ETA are snapshots independent of live remaining time. |
| `model_history`, `eta_models` | Path-free training observations and persisted global models, independent of user history. See [training arguments and scheduling](14_eta_scheduling.md). |
| `settings` | Manager log level, system-wide certificate inactivity limit and display prefixes, transcode and translator defaults including private provider configuration, and last selected directories by purpose and device (not directory listings). |
| `devices`, `device_auth` | Paired worker settings, availability, telemetry, certificates and renewal state. |
| `virtual_devices` | Manager-side translation endpoints, private keys, models, availability and alarms. |

## What “done” means

| Submission | Queued immediately | After verified SRT publication |
| --- | --- | --- |
| `video` | Video encode | — |
| `photo` | AVIF batch | — |
| `whisper` | Audio → Whisper | No follow-up |
| `whisper_llm` | Audio → Whisper | Translation |
| `whisper_video` | Audio → Whisper and video | No follow-up |
| `whisper_video_llm` | Audio → Whisper and video | Translation |

Combined submissions create two waiting rows atomically. Audio extraction and Whisper share one lease and a local WAV. Video uses the same ordered inputs and trims without subtitle flags. Each row has its own UID, worker choice, retries and publication. Neither reader waits for the other. Only the separate stages are stored, never a combined waiting row.

The manager enqueues translation in the same transaction that records successful SRT publication. It uses the selected LLM worker or the default at enqueue time. `tran_inmediate` prioritizes the translation within its queue. Standalone translation also waits on any producer of its SRT. Video and translation retain the recognition UID as `parent_uid` through recovery.

The WebUI groups stages by `parent_uid` or, for a root, its own UID within each state. While Whisper runs, a requested translation is read-only; the scheduler sees no translation job until publication. A translation stays in Waiting with queued media from the same group, then moves to Translations when it is the only waiting stage. Completed stages reunite by group ID. A manual retry creates a new root task with a fresh UID and retry budget. It removes only the corresponding failure in the same transaction.

Workers and manager-side translations write `svt-<lease>-<index>.part<suffix>` siblings. These names keep the media extension but avoid the leading dot that can set a persistent hidden attribute on SMB. The file picker and batch probes exclude these temporary files. The manager rejects missing, empty or symlink targets, probes video/photo outputs and requires AV1. Only the manager publishes by same-directory replacement, reserving names first if overwrite is off. A photo batch is not one atomic filesystem transaction.

Only successful video/photo publication can authorize source deletion. If recognition still needs an input, the manager records that deletion request in the unfinished reader’s payload, not in user-visible history or the worker assignment. On successful recognition it rechecks all readers. Waiting, running and failed recognition protect the source. Translation reads the SRT, so it does not delay cleanup.

After deleting a source, the manager removes its immediate parent folder only if it is empty. Hidden files and subfolders count as contents. Cleanup never walks up the directory tree.

## Attempts and controls

Claim moves a waiting row to running transactionally. Physical leases reserve their slot in the `checking` phase until [input checks](07_fleet_protocol.md#input-checks) succeed. The manager then resets the start time and releases the assignment. A lost reply reuses the stored assignment. Input check failures skip automatic retries. Media processing failures use the job's retry budget. Translation failures go directly to Failed; only missing cues are retried within the lease. Explicit cancellation moves work to Failed. Worker shutdown, virtual device deactivation, manager restart and lost contact return unfinished work to its queue with the same UID and retry count; a new lease uses fresh staging names. The manager removes old staging files and rejects stale reports. Worker cancellation terminates child processes, drops the temporary WAV directory and cleans stale targets.

Instant pause suspends physical media processes on the next control reply. Local LLM jobs reject it; manager-side virtual translations instead cancel and requeue. Drain pause blocks new assignments but allows current jobs to finish or be canceled. Resume continues suspended work. A manually offline virtual device remains disabled until brought online. A remote stop ends the current worker process without blocking a subsequent launch. An alarm blocks new assignments at its deadline without disconnecting the device. Maintenance clears the alarm and pauses the device when no running jobs remain. It preserves existing pause modes. See [HTTP controls](04_manager_http.md#devices).

**Offline → After current work** blocks new assignments on just that device and clears its alarm. A physical worker resumes suspended tasks, returns unacknowledged assignments to Waiting and exits after all active leases finish publication. The request is scoped to its current connection. A virtual device saves its offline flag immediately but finishes its active translation. **Immediately** instead cancels unfinished work and uses normal lease recovery and staging cleanup.

**Safe close** applies a temporary drain to physical workers, virtual devices and the manager API. It blocks claims, returns unacknowledged assignments to Waiting and lets suspended media run to completion. It does not rewrite saved pause modes, alarms or manual offline flags. Idle virtual providers report `online: false` during the drain. Cancellation removes the fleet drain but preserves individual offline requests.

After a three-second cancellation window, each idle physical worker gets the existing [stop command](07_fleet_protocol.md#worker-controls) on heartbeat. Maintenance waits for offline heartbeats or the normal contact timeout, all running leases, input checks and background publication work before asking Uvicorn to exit. Waiting jobs, including new follow-up stages, remain queued for restart.

The one-time local LLM pause is stored separately in `devices.llm_paused_until` and expires at its Unix cutoff. The daily window stays in device settings. Resuming during that window clears the one-time pause and records the window’s local start date in `devices.llm_skip`. The skip survives midnight and manager restarts but never matches the next window. Restoring the window or changing the schedule clears the skip.

Either restriction prevents a cold start, not reuse of the same backend and model path. A restriction that takes effect during input checks or before native loading returns the lease to Waiting without spending a retry. See [load permission](07_fleet_protocol.md#local-model-loads).

## Manager-only provider client

[translation.py](../manager/translation.py) handles configured manager API and virtual-device jobs. [Local inference](10_inference_plugins.md) runs inside the worker.

- `connection(settings)` trims and splits `llm_key` on semicolons. Returns three nonempty parts (base URL, key, model) or `None`. This checks shape, not connectivity.
- The manager reads the UTF-8 SRT with optional BOM before contacting the provider. An unreadable input goes directly to Failed. `translate(uid, task, source, settings, retry, provider, output, progress, dialogue)` flattens multiline cue text and batches whole `[index] text` lines by `max_input`. It sends the configured prompt and a translation instruction with the cue text to `POST <baseURL>/chat/completions` using Bearer authentication, `model`, `temperature`, `max_tokens` and `messages` (HTTPX timeout 120 seconds).
- Every batch and cue retry requests `enable_thinking: false` both at the top level and inside `chat_template_kwargs`. If the provider rejects one form, the manager retries with the other for the rest of the task. It reports an error rather than dropping both forms. Providers that ignore these options may still reason.
- The manager requests streaming and collects text deltas for **Live dialogue**. It also accepts plain JSON replies and retries without `stream` if the provider rejects that parameter. The preview is scoped to the running lease and excludes connection settings.
- The client reads `choices[0].message.content` and matches the first nonblank translation for each requested index, regardless of order. Indices are one-based positions in the file, independent of SRT IDs. For each missing index it resends only that line, with the same index, up to **System → Retry** additional times. Zero disables retries. Unresolved cues are omitted from the translated SRT; retained cues keep their original order, IDs and timing. Progress counts processed cues after each batch. If none translate, or a provider request fails, the job fails without publishing a file.
