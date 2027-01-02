# 04 · Manager HTTP API

[Contents](00_app_overview.md) · [Request models](05_manager_models.md) · [Queue internals](06_manager_queue.md) · [Fleet](07_fleet_protocol.md)

Use `http://127.0.0.1:38889` on the [Docker manager](../README.md#official-manager-images) host. Direct API access at `http://127.0.0.1:38888` is for [local testing and debugging only](../README.md#local-manager-for-testing-and-debugging-only). All paths below include the `/web` prefix, which nginx and Vite pass through unchanged. Media paths refer to the manager filesystem, not uploads. Model browsing targets the specified worker. Send JSON bodies with `Content-Type: application/json`; put scalar parameters in the query string and URL-encode paths. Braces mark path parameters. A successful action with no explicit return sends HTTP 200 and JSON `null`.

[app.py](../manager/app.py) defines the handlers except for [path.py](../manager/path.py). FastAPI also exposes `/web/docs`, `/web/redoc` and `/web/openapi.json`. Many response shapes are inferred only at runtime, so the tables below describe the actual return values.

**Access:** There is no HTTP login. A client can read paths, create directories, change credentials and request source deletion. Keep the service private. `SVT_UI_ORIGIN` is a comma-separated browser origin allowlist (default `http://localhost:38889,http://127.0.0.1:38889`), not authorization.

## From file to job

1. Call `GET /web/task/spawn?path=%2Fmedia%2Ffilm.mkv`. For video, keep both `info` and `args`. For a photo, keep the whole object.
2. Read `GET /web/settings/transcode` and send its result as `settings` in `POST /web/task/submit`. For video, include `type: "video"`, `input: [info]`, the suggested `args` and a full MP4 path as `output`. For multiple clips, compute shared arguments first. For photos, include `type: "photo"`, use an array of probe results as `input`, a directory as `output` and `{crf, cpu_used}` as `args`. See the [complete video example](11_api_walkthrough.md).
3. Save the returned integer UID. Look for it in `/web/task/waiting` or `/web/dashboard`. A successful submission does **not** mean an eligible device is online. Completed records retain their UID.

A standalone translation needs no probe. Example body for `POST /web/task/submit/llm` (the source must exist):

```json
{
    "input": "/media/film.en.srt",
    "output": "/media/film.ja.srt",
    "overwrite": false,
    "args": {
        "original": "en",
        "destination": "ja"
    }
}
```

## Health and settings

| Method and path | Handler | Input → result |
| --- | --- | --- |
| GET /web/health | `health` | Returns `{status: "ok", closing, manual_stop, functions, active, media_workers, llm_workers, llm_default}`. `closing` indicates a pending safe close. `manual_stop` lists the names of online workers without remote stop support. Function values are null or a diagnostic. `translator` and `auto_translator` report a problem only when no LLM worker is configured. `llm_default` is the default worker ID or null. `media_workers` lists physical worker IDs, names, online and paused flags and eligible `kinds` after initial setup. Offline and paused workers still count toward configured functions. `llm_workers` lists configured IDs, names, models, virtual flags and pause/online status. `ffmpeg` checks **FFprobe** on the manager. Unlike configured functions, `active` lists only kinds (`video`, `photo`, `whisper`, `llm`) with an available provider, excluding paused, offline, rechecking and past-deadline devices. |
| PUT /web/shutdown | `safe_close` | Start a [fleet drain](06_manager_queue.md#attempts-and-controls). Returns immediately; repeating the request does not reset the grace period. Preview mode or a nonstandard server → 409. |
| DELETE /web/shutdown | `cancel_close` | Remove the drain without changing saved pause or offline settings. Cannot recall a stop already sent. Manager already exiting → 409. |
| POST /web/health/recheck | `recheck` | Marks known devices for an asynchronous inventory refresh on heartbeat. Returns null, not new results. |
| GET /web/settings/system | `system` | Fleet-wide `SystemSettings`. |
| POST /web/settings/system | `save_system` | Replaces `SystemSettings`, applies the manager log level immediately and recalculates unexpired worker deadlines from last contact. Returns the saved settings. |
| GET /web/settings/transcode | `transcode` | Current `TranscodeSettings`. |
| POST /web/settings/transcode | `save_transcode` | Replaces settings with the supplied `TranscodeSettings`; returns saved values. |
| GET /web/settings/translator | `translator` | Current `TranslatorSettings` with a nonempty second credential segment masked. |
| POST /web/settings/translator | `save_translator` | Replaces `TranslatorSettings`; returns the masked read view. |

Settings writes are replacements, not patches. Omitted defaulted fields revert to model defaults. Set `default_worker_id` to an ID from `llm_workers` or null for initial selection. For an existing manager API connection, send `llm_key` as `baseURL;key;model`. Sending `••••••••` in the key slot retains the previous secret only if the base URL is unchanged; otherwise supply a new key. Do not log the request body.

## Devices

| Method and path | Handler | Input → result |
| --- | --- | --- |
| GET /web/devices | `devices` | Paired devices with inventory (including offline devices) and virtual devices. |
| POST /web/devices/virtual | `add_virtual` | Body: `{alias, base_url, api_key, model}`. Creates a translation-only device. Supply the HTTP(S) base URL without `/chat/completions`. |
| PUT /web/devices/virtual/{device} | `configure_virtual` | Same body. An omitted or empty key retains the stored secret only if the base URL is unchanged. |
| POST /web/devices/pair | `invite` | Creates the only active invitation, replacing any earlier one. The optional JSON body `{"alias":"This device"}` sets the initial device alias on enrollment. Returns `{id, code}`. The client appends `@address` to the code. |
| POST /web/devices/pair/{device} | `pairing_status` | Poll every second using the invitation ID. Returns `{status: "waiting"}` and extends the deadline to 13 seconds from now, `{status: "paired", device}` with the initial worker record after enrollment, or `{status: "inactive"}` for a canceled, replaced or expired invitation. |
| DELETE /web/devices/pair/{device} | `cancel_invite` | Invalidates an outstanding invitation by ID, not by code. Returns null. |
| PUT /web/devices/{device}/name | `rename_device` | Body: `{name: string}`. Updates only the worker’s display name, without completing setup. Blank restores the hostname. Unknown device → 404. Returns null. |
| PUT /web/devices/{device} | `configure` | Body: `DeviceSettings`. New or changed mappings require [verification](07_fleet_protocol.md#mapping-checks) before any write. Unknown device → 404, offline/stopping or concurrent edit → 409, invalid folder or rule → 400/422, worker error → 502, three-second timeout → 504. The first successful save clears the setup pause; later edits preserve pause state. Returns null. |
| POST /web/devices/{device}/confirm | `confirm` | Approves a requested expired identity for renewal for five minutes; no eligible request → 409. Returns null. |
| POST /web/devices/{device}/pause | `pause` | Query `paused=true` or `paused=false` and optional `mode=drain` (default) or `mode=instant`. Any pause change during setup, safe close or physical worker shutdown drain, or instant pause during local inference → 409. |
| POST /web/devices/{device}/pause-llm | `pause_llm` | Future Unix seconds `until` sets a one-time pause; no parameters clears it. Instead, `busy=resume` skips the current daily window and clears any one-time pause; `busy=restore` reinstates the window without changing a one-time pause. Unknown or virtual device → 404; setting without a local plugin or a busy action outside the window → 409. |
| POST /web/devices/{device}/check | `check_tools` | Returns and saves `{ffmpeg, whisper, llm}` from the selected worker. Offline or stopping → 409, probe error → 502, ten-second timeout → 504. |
| POST /web/devices/{device}/stop | `stop_worker` | Online worker with `can_stop`. Query `mode=drain` blocks new assignments and returns immediately; the worker exits after active work is published. Default `mode=instant` waits for an offline heartbeat and recovers unfinished leases. Both clear the alarm. Unsupported, offline, immediate stop in progress or connection changed during immediate stop → 409; no immediate acknowledgment within 12 seconds → 504. |
| POST /web/devices/{device}/offline | `offline` | Virtual devices only. Required boolean query `offline`; true blocks new work and either finishes active translations (`mode=drain`) or requeues them (`mode=instant`, default). False re-enables dispatch. Clears the alarm. |
| POST /web/devices/{device}/alarm | `alarm` | Optional `deadline` in future Unix seconds; omit to clear. Stops new assignments at the deadline and pauses the device once idle. Unknown device → 404. |
| DELETE /web/devices/{device} | `revoke` | Removes the device and its authentication record; running assignments or pending stages pinned to the device → 409. Returns null even for an absent ID. |

Both device types expose `online`, `draining` and nullable `deadline`. A device going offline after current work reports `draining: true` and `paused: true` to exclude new assignments. Paired devices also report `background` (started with `-d`), `can_stop` (supports remote shutdown), `setup_pending`, `instant` and `local_llm`. Virtual devices return `{id, virtual: true, paused, online, offline, draining, deadline, config: {alias, base_url, model}}` without the API key. The saved `offline` flag can be true while the last translation is still online. They use the same pause and delete routes but no pairing or certificates.

A paired device has `virtual: false`, `id`, `config`, `inventory`, `paused`, `online`, `last_contact`, `expires`, `expired`, `confirmation_required`, `presence` (nullable), `cpu` (percent) and `memory` (used bytes). Contact and expiry are Unix seconds. See [wire types](07_fleet_protocol.md) for inventory versus presence.

`llm_paused_until` is the unexpired one-time cutoff in Unix seconds or null. `llm_busy_date` is the local start date (`YYYY-MM-DD`) of the current [daily window](05_manager_models.md), or null outside it. `llm_busy_skipped` indicates a skipped current window. `llm_load_blocked` is true during a one-time pause or an unskipped window. A matching resident model can still translate. These controls do not change the device-wide `paused` state.

## Filesystem and probing

| Method and path | Handler | Input → result |
| --- | --- | --- |
| GET /web/path/home | `get_home_path` | Resolved home directory of the manager account as a string. |
| GET /web/path/ls | `list_directory` | Query absolute `path` and `device` (default `manager` or a physical worker ID). Returns a fresh `ApiPath` of naturally sorted, non-hidden names. Manager `filter` defaults to `video`; combine `video image model subtitle` with spaces, or pass an empty filter for folders only. Workers always list folders and BIN/GGUF files. On Windows, `/` lists drives and `/C:/Models` browses the C drive. Invalid directory → 400, unknown worker → 404, offline/stopping → 409, timeout → 504. |
| GET /web/path/last | `last_directory` | Query `purpose` (`input`, `output` or `multi-output` for the manager; `model` with a worker `device` ID). Returns the last selected directory string or null. |
| PUT /web/path/last | `remember_directory` | Same query; body is a JSON string containing a full directory starting at `/`. Saves only this preference in SQLite, shared across browsers. |
| GET /web/path/mkdir | `mkdir_path` | Query absolute `path`. **Creates** the manager directory and missing parents despite using GET. Existing directory is accepted. Returns null. |
| GET /web/task/spawn | `spawn` | Query `path`. Returns `VideoTaskSpawnResponse` or `ImageInfoForTask`; does not enqueue. |
| GET /web/task/spawn/batch | `batch` | Query directory `path` and `type=image` or `type=video`. Returns an ordered array of single-file probe results, non-recursively. A probe error fails the request. |
| POST /web/task/spwan/multi | `multi` | Body: nonempty JSON array of `VideoInfo`. Checks compatibility and returns one `VideoTranscodeArgs`. **spwan** is the literal route spelling. |

## Submission and editing

| Method and path | Handler | Body and optional query → result |
| --- | --- | --- |
| POST /web/task/submit | `submit` | `VideoTaskInfo` or `ImageTaskInfo`; `priority=false`, `update=<uid>`. Returns new or edited UID. |
| POST /web/task/submit/llm | `submit_llm` | `LLMTaskInfo`; `update=<uid>`. Returns new or edited UID. No priority parameter. |

- Optional `transcode_worker_id` (video/photo) and `whisper_worker_id` (recognition) restrict dispatch to a compatible worker; null means unrestricted. `llm_worker_id` pins a requested translation. Combined submissions return the recognition UID and queue a separate video UID in the same transaction. Edit each stage by its own UID.
- Media inputs must be nonempty, existing and distinct after resolution. Destinations must be unique, separate from inputs, with existing parent directories. Existing outputs require overwrite permission. Media jobs carry their settings. Standalone translation accepts a top-level `overwrite` boolean, defaulting to the manager setting at submission. The manager checks that choice again at publication.
- The required media `type` selects a [pipeline](06_manager_queue.md#what-done-means). Video stages require positive bitrate and MP4 output. Whisper requires `subtitle`; LLM variants also require a distinct `tran`. Every requested destination is checked.
- For images, `output` is a directory. Each `output_name` must be nonblank and contain neither slash nor backslash. The manager appends `.avif`.
- Translation requires an existing SRT input, a distinct SRT output and different languages. Optional top-level `worker_id` must identify a configured LLM worker from health. An omitted or null ID uses the default worker at enqueue time. Both local and virtual workers can be selected while offline or paused.
- Both submission routes accept `retry_uid` instead of `update`. It identifies the failed stage to replace, not the new task’s UID. The manager queues a new independent task and removes the failure in one transaction. In `--test` mode, retries can use fictional sample paths.
- An edit must target a waiting job in the same editor. Video pipeline options may change. Only images may change their input list. Edits retain queue position unless prioritized. Priority places the job ahead of the current first waiting item.

## Monitoring, queue operations and history

| Method and path | Handler | Input → result |
| --- | --- | --- |
| GET /web/dashboard | `dashboard` | `{devices, running, waiting, waiting_groups, waiting_llm, completed, failed}`: online devices, running stages, raw queued stage count, Waiting row count, Translations row count and grouped counts for Completed and Failed. Pending translations count toward the queue display totals, not the raw queued stage count. |
| GET /web/task/running | `running_details` | Query `uid`. Original submission for the running stage, without worker credentials, mapped paths or staging data. No longer running → 404. |
| GET /web/task/running/dialogue | `running_dialogue` | Query `uid`. Running translation only; otherwise 404. Returns `null` before a preview arrives, then `{messages, output, buffered}` for the current exchange. Each message has `role` and `content`. With `buffered: true`, the provider returns whole replies and the latest complete pair is shown. No HTTP caching or dialogue history. |
| POST /web/task/running/cancel | `cancel` | Query `uid`. Cancels background work or fails the lease without retry. Not running → 404. Returns null. |
| GET /web/task/waiting | `waiting` | Ordered video, image and Whisper views. |
| GET /web/task/waiting/llm | `translations` | Ordered translation views. The two tables share only the UID sequence and ordering convention. |
| GET /web/task/waiting/stream | `waiting_stream` | Server-sent events for one grouped queue: Waiting by default, Translations with `llm=true`. |
| POST /web/task/waiting/sort | `reorder` | Body: `ApiSort`, e.g. `{"uid":8,"last":4,"next":9}`. Places the item between neighbors. Works for media and translations. Missing or cross-queue neighbors → 409. Returns null. |
| POST /web/task/waiting/delete | `remove_waiting` | Query `uid`. Deletes a waiting row; stale UID → 409. Returns null. |
| POST /web/task/waiting/llm/delete | `remove_waiting` | Same handler and state check; neither alias restricts job kind. |
| GET /web/task/failed | `failed` | Failed views, newest finish first. |
| POST /web/task/failed/retry | `retry_failed` | Query `uid`. Revalidates one failed stage with its saved settings and returns the new task’s UID. No longer failed → 409. In `--test` mode, queues in memory without checking sample paths. |
| GET /web/task/completed | `completed` | Stored result objects, newest finish first. |
| POST /web/task/completed/delete | `remove_completed` | Query `uid`. Deletes only the completed history row, not files or training samples. |
| POST /web/task/failed/delete | `remove_failed` | Query `uid`. Deletes only a failed row; absent or other state is a no-op. Returns null. |
| POST /web/task/{state}/clear | `clear` | `state` must be `failed` or `completed`. Deletes those database records, not media. Returns null. |

**Queue stream:** Each connection starts with `reset: true` and a snapshot of the selected queue. Subsequent messages use `reset: false`. Remove the group IDs in `remove` and the old copies of groups in `upsert`, then insert the `[index, group]` pairs in ascending zero-based index order. Apply `forecasts` by group ID, first to the main stage and then to each entry in `related`; a null entry clears the placement. Upserts always include corresponding forecasts. Running progress can change forecasts without resending file metadata. Idle keep-alive comments contain no task data.

**Grouped lists:** pass `grouped=true` to either waiting snapshot endpoint, Failed or Completed to get one row per `group_uid` in that state. The first stage carries the remaining stage records in `related`. Each keeps its own UID, paths and forecast or execution data. Failed tags use `kind`, not downstream requests. Grouped completed videos expose subtitle results as stages rather than duplicating them in `subtitles`.

Grouped Waiting includes a translation only alongside waiting media from its group. Grouped Translations lists the remaining translation-only groups. While Whisper runs, a read-only `pending=true` translation uses the producer UID for display only and follows the same rule. Without grouping, both endpoints return only actual queued stages of their respective types.

When a grouped waiting stage has a placement but lacks an `estimated_finish`, `earliest_finish` gives the delay until its planned start plus known phase durations, in seconds. This is a lower bound, not a full finish forecast.

For grouped sorting, set `grouped: true` and pass group IDs as `uid`, `last` and `next`. For deletion, repeat the `uid` query parameter for each displayed, non-pending stage. Only matching records in the selected state are removed. A stale waiting UID rolls back the entire deletion.

**Running row:** `uid, group_uid, type, device, worker_name, dispatch_eta, kind, phase, progress, detail, elapsed, eta, suspended, inputs, photo_folder, outputs, args, retry, error, media_seconds, metrics`. `media_seconds` is trimmed duration for video and recognition; `metrics` contains available live FFmpeg fields. Elapsed and remaining ETA are seconds (zero ETA means unavailable); paths are arrays of manager-side strings. `photo_folder` is the common source directory with System prefixes hidden for photos, otherwise null. Provider jobs use the selected virtual device ID or `manager` for a configured manager API connection.

**List rows:** `display.inputs` and `display.outputs` are compact path arrays with System prefixes hidden. Photo batches use the common source directory in all lists. Original paths are unchanged. Waiting rows include provisional `device`, `worker_name`, stage duration `planned_eta` and time until completion `estimated_finish` (each nullable). Both intervals are in seconds; only `estimated_finish` includes queue time. History includes actual `device`, `worker_name`, `retry` and nullable `dispatch_eta` in seconds.

**Waiting/failed row:** `view(row)` expands the original payload and adds `uid, sort, retry, type, eta, error, time`. The error list accumulates messages. Time is the last finish timestamp or null.

**Completed row:** `uid, type, input, args, output, total_consumed, finished_time`. Duration is a formatted time span; finish time is UTC ISO 8601. Video output is a `VideoInfo` with a separate `subtitles` map of published paths keyed by `whisper` and/or `llm`, image output is an array of `ImageInfo`. Whisper returns input paths, the subtitle language as `args` and an SRT output path. Translation returns path strings and language arguments.

## Errors and application lifecycle

FastAPI request validation normally returns 422 with a structured `detail` array. The `invalid` handler maps `ValueError` and `FileNotFoundError` to 422 with a string `detail`. Other explicit HTTP errors are listed above. A job failure **after** submission is queue state, not an HTTP error from the original request.

`lifespan(app)` creates the queue and fleet, starts gRPC and schedules maintenance and ETA training. In [local debug mode](../README.md#local-manager-for-testing-and-debugging-only) it seeds an in-memory queue instead of scheduling either loop. HTTP and gRPC listeners still start; filesystem routes still access the host. Shutdown stops the fleet, cancels and awaits background tasks and input checks, then closes SQLite.
