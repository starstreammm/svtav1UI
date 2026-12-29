# 06 · Queue, publication and provider translation

[Contents](00_app_overview.md) · [HTTP API](04_manager_http.md) · [Fleet](07_fleet_protocol.md)

[queue.py](../manager/queue.py) serializes SQLite mutations on one asyncio event loop. Use **one manager per database**. A UID identifies the job across retries. A lease identifies just one assignment; progress, cancellation and staging must use the current lease.

## State and storage

The [official manager images](../README.md#official-manager-images) mount private data at `/app/manager/data`. A normal [local test run](../README.md#local-manager-for-testing-and-debugging-only) uses `manager/data/` in the checkout. Keep the queue and fleet CA together and separate from worker storage. The `--test` option refuses an existing v6 or v7 file and uses an in-memory database and CA.

[storage.py](../manager/storage.py) enables foreign keys on each connection. Initialization depends on the database contents:

- **Empty database or debug session:** one `executescript` call starts the transaction, creates the final tables, indexes and view, and seeds the UID counter at zero. Both waiting tables use the same `WAITING_FIELDS` column order for the `UNION ALL` view.
- **Empty v7 with a v6 file:** the manager attaches v6 read-only and includes the data-only `IMPORT_V6` statements in that same script. The original UID counter replaces zero. New history and dependency fields default to null. A failure rolls back creation and import together.
- **Populated v7:** no DDL, import, reseeding or schema repair. The manager clears heartbeat freshness and [Queue](../manager/queue.py) recovers interrupted leases. Existing files are never dropped to make startup work.

See [upgrades](13_deployment.md#pairing-and-persistent-state) before changing schema versions.

| Table | Responsibility |
| --- | --- |
| `waiting_media` | Explicit type, payload, sort and priority, retry/error history, ETA, per-worker plans and optional parent UID. |
| `waiting_llm` | Separate translation queue with provider routing, estimates and optional parent UID. |
| `sequence` | Allocates UIDs across both tables. The read-only `waiting` view combines them. |
| `jobs` | Running lease, immutable assignment, current phase/progress, or failed/completed user history. Worker name and dispatch ETA are snapshots independent of live remaining time. Imported history falls back to the device ID and has no snapshot or parent link. |
| `model_history`, `eta_models` | Path-free training observations and persisted global models, independent of user history. See [training arguments and scheduling](14_eta_scheduling.md). |
| `settings` | System-wide certificate inactivity limit and display prefixes, transcode and translator defaults including private provider configuration, and last selected directories by purpose and device (not directory listings). |
| `devices`, `device_auth` | Paired worker settings, availability, telemetry, certificates and renewal state. |
| `virtual_devices` | Manager-side translation endpoints, private keys, models, availability and alarms. |

## What “done” means

| Media type | First lease | After verified SRT publication |
| --- | --- | --- |
| `video` | Video encode | — |
| `photo` | AVIF batch | — |
| `whisper` | Audio → Whisper | No follow-up |
| `whisper_llm` | Audio → Whisper | Translation |
| `whisper_video` | Audio → Whisper | Video |
| `whisper_video_llm` | Audio → Whisper | Independent video and translation |

Both recognition phases run on one worker under one lease. The temporary mono WAV stays local. For a combined job, Whisper reads the original inputs with the requested trims. Once the manager publishes, for example, `film.en.srt`, it records that completion and queues the requested children in one SQLite transaction. Video retains the original inputs, order, trims and encode settings but clears subtitle flags. Translation reads the published SRT and is pinned to the default worker when enqueued. Changing the default does not move pinned work. Each child has its own UID and retains the recognition UID as `parent_uid` across claims and recovery. Completed video rows list published sibling and parent subtitles still present in history; the link never requires a matching history row. The original language and target must differ. The wire flag `tran_inmediate` prioritizes the translation, not the video dependency.

Separately submitted videos wait for recognition sharing any resolved input or the output stem. A late submission during encoding is checked again after probing and before publication; the encoder slot is free during this wait. A failed or canceled recognition blocks affected video until retried successfully or explicitly discarded from Failed. Standalone translation also waits on the producer of a matching SRT. Local translation occupies the whole worker until its model is unloaded.

Workers write hidden `.svt-<lease>-<index><suffix>` siblings. The manager rejects missing, empty or symlink targets, probes video/photo outputs and requires AV1. Publication uses same-directory replacement, reserving names first if overwrite is off. A photo batch is not one atomic filesystem transaction. Only successful video/photo jobs may delete sources, and never while another waiting or running task references them.

## Attempts and controls

Claim moves a waiting row to running transactionally. Physical leases reserve their slot in the `checking` phase until [input checks](07_fleet_protocol.md#input-checks) succeed. The manager then resets the start time and releases the assignment. A lost reply reuses the stored assignment. Input check failures skip automatic retries; a processing failure records the error and uses the configured retry budget. Explicit cancellation moves work to Failed. Worker shutdown, virtual device deactivation, manager restart and lost contact return unfinished work to its queue with the same UID and retry count; a new lease uses fresh staging names. The manager removes old staging files and rejects stale reports. Worker cancellation terminates child processes, drops the temporary WAV directory and cleans stale targets.

Instant pause suspends physical media processes on the next control reply. Local LLM jobs reject it; manager-side virtual translations instead cancel and requeue. Drain pause blocks new assignments but allows current jobs to finish or be canceled. Resume continues suspended work. A manually offline virtual device remains disabled until brought online. A remote stop ends the current background worker process without blocking a subsequent launch. An alarm blocks new assignments at its deadline without disconnecting the device. Maintenance clears the alarm and pauses the device when no running jobs remain. It preserves existing pause modes. See [HTTP controls](04_manager_http.md#devices).

## Manager-only provider client

[translation.py](../manager/translation.py) handles configured manager API and virtual-device jobs. [Local inference](10_inference_plugins.md) runs inside the worker.

- `connection(settings)` trims and splits `llm_key` on semicolons. Returns three nonempty parts (base URL, key, model) or `None`. This checks shape, not connectivity.
- The manager reads the UTF-8 SRT with optional BOM before contacting the provider. An unreadable input goes directly to Failed. `translate(task, source, settings, provider, output, progress)` separates cue IDs, timing and text, flattens multiline cue text and batches whole cues by `max_input`. It sends the configured prompt and a translation instruction with the cue text to `POST <baseURL>/chat/completions` using Bearer authentication, `model`, `temperature`, `max_tokens` and `messages` (HTTPX timeout 120 seconds).
- The client reads `choices[0].message.content`, removes the optional leading `Singal: yyytttqqq.` line requested by the default prompt, requires one nonblank line per cue, calls `progress(percent, detail)` after each batch and writes UTF-8 SRT with the original IDs and timing. Format, provider and line-count errors propagate to `Queue.finish`.
