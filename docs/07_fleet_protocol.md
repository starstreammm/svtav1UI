# 07 · Fleet gRPC API and authentication

[Contents](00_app_overview.md) · [HTTP devices](04_manager_http.md#devices) · [Worker client](08_worker_runtime.md) · [CA flow](12_fleet_ca.md)

[fleet.proto](../fleet.proto) defines three unary calls on `svt.v5.Fleet`. Each request and response is an `Envelope` whose field 1, `json`, is a **string** containing JSON. [Python](../manager/fleet.py) uses protobuf `StringValue.value`. The [Rust client](../worker/src/identity.rs) uses Tonic's `ProstCodec<String, String>`, which encodes the same field. No bindings are generated: keep both sets of method paths in sync with the schema. The objects below describe the decoded string. Refresh sends an empty envelope.

## RPCs

Workers default to the ports below. For remapped ports, use `svt-worker pair TOKEN --port TLS,MTLS`. The [local test and debug manager](../README.md#local-manager-for-testing-and-debugging-only) listens on them directly. In the manager and AIO images, [nginx](../docker/nginx.conf) forwards TCP 33300 to loopback 38890 and TCP 33301 to loopback 38891. TLS terminates in [Fleet](../manager/fleet.py), not nginx. The HTTP `/web` prefix does not apply to gRPC method names.

| Method | Transport | Request | Successful response |
| --- | --- | --- | --- |
| `/svt.v5.Fleet/Enroll` | TLS, 33300 | `Enrollment` | Issued credentials; creates a paused device. |
| `/svt.v5.Fleet/Refresh` | mTLS, 33301 | Empty envelope | Replacement credentials for the same UUID. |
| `/svt.v5.Fleet/Heartbeat` | mTLS, 33301 | `Heartbeat` | Contact timing plus `cancel: string[]`, `recheck: boolean`, `suspend: boolean`, optional `keep_llm: boolean` and `stop: boolean`, and `job: assignment or null`. |

**Contact timing** is `{last_contact, expires}` in Unix seconds. **Issued credentials** add `id` (worker UUID), `cert` and `key` (PEM strings). Keep the response private. The inactivity deadline is separate from the certificate's X.509 validity.

## Payloads

[models.py](../manager/models.py) validates the following classes:

| Class | Decoded JSON fields |
| --- | --- |
| `Enrollment` | `code` (secret portion only) and `inventory: Inventory`. |
| `Inventory` | Strings `name, cpu, gpu, os, memory_info` (last defaults to empty), integer `cores`, positive total `memory` bytes, string maps `tools` and `plugins`, booleans `ffmpeg, whisper, whisper_gpu, whisper_npu`, numeric `benchmark_seconds` (zero if unavailable). Here `cpu` is the CPU model. |
| `ToolPresence` | Booleans `ffmpeg`, `whisper` and list of plugin names `llm`. File presence only. |
| `Report` | String `lease`, `phase` (video/photo/audio/whisper/llm), phase-active `seconds`, prior `audio_seconds` for recognition, `photo_seconds` for completed photo jobs, numeric phase `progress` (0–100), `detail` (up to 4096 characters), optional `metrics` and `dialogue` (below), `state` (`running`, `done` or `failed`). |
| `Heartbeat` | Optional `background` (`-d`), `can_stop` (supports remote shutdown) and `offline` (shutdown) flags, optional `check`, `ls` and `mapping` responses, optional nullable `inventory`, numeric `cpu` usage (0–100), integer `memory` used (bytes ≥ 0), `input_check` (below), `reports` array of zero to two reports. `unique_reports()` rejects duplicate leases. |

The optional `metrics` object contains strings of up to 64 characters from one FFmpeg progress block: `frame`, `fps`, `stream_0_0_q`, `bitrate`, `total_size`, `dup_frames`, `drop_frames` and `speed`. Omit unavailable fields. The manager keeps only the latest block per lease in memory.

For local LLM jobs, optional `dialogue: {prompt, output}` carries the current user message and raw generated text so far. Each string accepts up to 65,536 characters; workers send at most 64 KiB each, marking a truncated prefix with an ellipsis. The manager prepends the assigned prompt messages and keeps the latest snapshot in memory only for the active lease. Older workers do not provide previews.

For a running photo job, `progress` is the percentage of images completed and `seconds` is active encoding time through the last completed image. On success the worker sends `photo_seconds`, one positive finite duration in seconds per input, in assignment order. If the list is missing or its length differs from the input count, publication can still succeed but the manager logs a warning and skips training for that lease.

Example decoded heartbeat after enrollment:

```json
{
    "inventory": null,
    "input_check": null,
    "cpu": 26.5,
    "memory": 4294967296,
    "reports": []
}
```

**Assignment:** starts with the submitted [task model](05_manager_models.md#media-and-submission-models). The manager translates the input paths and `output` for this worker, then adds:

- `kind`: `video`, `photo`, `whisper` or `llm`; `lease`: opaque attempt identifier.
- `targets`: translated staging paths, one per photo or one for the entire job. Write **only** to these, never to the final `output`. The manager assigns `svt-<lease>-<index>.part<suffix>` names.
- `config`: device settings without `rules`, `mode` or `llm_busy`. GPU/NPU use requires both inventory support and opt-in.
- `translator`: current recognition and generation settings without `llm_key`, `llm_type` or `default_worker_id`. For `kind: "llm"`, the manager adds `translator.retry` (System retry count, 0–8) for single-cue retries. Upgrade the manager and local translation workers together for indexed translation.

## Local model loads

Local translation assignments include `check_llm_load: true`. Only on a cache miss, immediately before native loading, the worker sets `request_load: true` on its running LLM report and waits. The manager checks the current one-time pause and daily window. If blocked it recovers the task without a retry and returns the lease in `cancel`. Otherwise the heartbeat reply includes `load_for_ms`, valid no later than the next minute boundary. The worker counts from before sending that heartbeat and requests again if the grant expired in transit. There is only one active inference lease per worker.

Reusing the same plugin and model path requires no grant, even across a window boundary. Once the batch drains and unloads, the next load needs a new grant. Older workers receive dispatch-time filtering only; update both ends for the final load check.

## Input checks

Before sending an assignment, the manager replies with `job: null` and `input_check: {lease, paths}`. These are the translated input paths in assignment order, including a one-element list for local translation. Off the heartbeat loop, both hosts hash each input with SHA-256 from byte zero up to 3 MiB (3,145,728 bytes) or EOF, whichever comes first. The worker sends `input_check: null` while idle or hashing, then `{lease, sha256: [lowercase hex digests]}` or `{lease, error}` in that field. Omitting the field on a normal heartbeat indicates an outdated worker.

Repeated requests for the same lease reuse the worker's result. The manager accepts results only from the assigned worker for the active lease. It releases the stored assignment only when every digest matches. An input error, missing checksum, mismatch or unsupported worker sends the task directly to Failed. When a reply stops requesting the check, the worker drops it.

## Mapping checks

Before saving new or changed shared-path rules, the manager sends one `mapping: {id, paths}` probe to the selected worker. Each path is an absolute worker filename ending in a unique `.svt-map-<32 hex digits>`. The manager keeps the corresponding manager paths locally. Regex rules match complete manager directory names with or without a trailing slash, never filenames. Each match expands its own replacement groups. Use a fixed manager directory before recursive patterns; discovery does not descend through directory symlinks. A rule with no matching folder fails.

The worker exclusively creates each file, writes the probe ID as UTF-8 and closes it before reporting `mapping: {id}` or `mapping: {id, error}`. The manager matches the authenticated worker and probe ID, polls for each regular file, checks its exact contents and deletes it. Discovery, the worker response and verification share a three-second deadline. A failure leaves settings and setup pause unchanged. The worker cleans up leftover files after a failed write or a lost or timed-out probe. Unchanged, reordered or removed rules and display-only hidden prefixes require no challenge.

## Worker controls

**Settings → Check** sends `check: {id}` in the next heartbeat reply. The worker responds with `check: {id, presence: ToolPresence}` or `check: {id, error}`. The manager matches the authenticated device and request ID and times out after ten seconds. This check does not replace the full inventory or change dispatch.

**More → Offline** uses the same `stop: true` reply for both modes. **Immediately** sends it on the next heartbeat; **After current work** blocks new assignments but continues processing reports until all active jobs finish publication. The manager offers shutdown for workers reporting `can_stop: true` or `background: true` (older workers honor it only with `-d`). The worker cancels any remaining jobs, sends an offline heartbeat and exits. A certificate refresh cancels a pending stop so it cannot affect a later run.

## Worker model browsing

While a model picker request is pending, the manager includes `ls: {id, path}` in the selected worker’s heartbeat reply, including during the setup pause. The worker lists one directory off the heartbeat thread and immediately sends a heartbeat with `ls: {id, dir, file, error?}`. Only non-hidden directory names and BIN/GGUF filenames are returned, never file contents. On Windows, `/` lists drives. The manager matches the authenticated worker and request ID, discards late responses and times out after ten seconds.

## Heartbeat reconciliation

1. Save utilization and optional inventory. A fresh inventory clears the recheck request. Rechecks run when idle and suppress new claims until inventory arrives.
2. Match reports to this worker's running leases. Unknown leases go in `cancel`. Ignore reports already being finalized. Apply progress, fail or start asynchronous publication. A cancellation list suppresses assignment in that reply.
3. Determine eligibility: `ffmpeg` enables video and image; `whisper` plus a configured ASR path enables recognition; local translation requires a configured model and the chosen backend in `plugins`. An explicit stage pin restricts placement to that worker. Only the default worker can claim unpinned translations.
4. Re-send an unreported outstanding lease rather than claiming a duplicate. Recover unacknowledged work on pause or a fresh worker inventory. Otherwise claim at most one new job subject to [slot rules](14_eta_scheduling.md). `keep_llm` keeps a local model available between consecutive translations, including input checks. Publication alone does not retain a model when no translations remain for that worker. False or absent ends the batch after active inference returns. Cancellation stops active inference regardless of `keep_llm`.

## Pairing and renewal

The HTTP invitation contains `secret.base64url(public_CA_DER)` without padding. The browser appends `@address` before copying. Neither part of the code contains `@`. The worker uses the CA to authenticate `svt-manager.internal` at the supplied host and sends just the secret to Enroll. Only one invitation can be active. It lives in memory, is single-use and expires 13 seconds after creation or the last successful status check. A worker presents its client certificate on the second port. The manager derives the UUID from its common name, not a request field.

On renewal, a new serial is pending until presented. The previous serial can still renew if the response was lost. Successful contact extends inactivity expiry even while paused. If inactive too long, a worker must request renewal, receive operator confirmation through HTTP, then refresh within the five-minute approval window. Re-pairing instead creates a new identity.

| gRPC status | Meaning / recovery |
| --- | --- |
| `INVALID_ARGUMENT` | Enrollment or heartbeat JSON failed validation. Correct the payload. |
| `PERMISSION_DENIED` | Invalid/expired invitation or replaced certificate. Pair with a fresh key. |
| `NOT_FOUND` | Device record absent. Pair again. |
| `FAILED_PRECONDITION` | Inactivity deadline passed. Confirm on the Device page, then refresh. |
| `UNAUTHENTICATED` | Refresh required, for example after the heartbeat goes offline or when presenting a superseded serial during rotation. |

## Python server reference

[fleet.py](../manager/fleet.py) implements the service. `Fleet` owns the queue reference, local CA, pending invitation and server handles.

| Symbol | Responsibility |
| --- | --- |
| `issue(name, issuer=None, purpose=None)` | Creates a P-256 key and self-signed CA or signed leaf certificate, including purpose and server DNS name where applicable. Returns certificate and key. |
| `key_bytes(key)` | Serializes unencrypted PKCS#8 PEM for storage or TLS. |
| `authority()` | Loads the private CA from `manager/data/authority.pem` or creates it with mode 0600. |
| `Fleet.__init__(queue)` | Loads the CA and initializes transient state. |
| `invite(alias="")` | Replaces any active invitation with a new UUID and secret, remembers the initial alias in memory and returns the HTTP invitation. |
| `pending_invite()`, `refresh_invite(device)`, `cancel_invite(device)` | Discard expired invitations, renew a matching active invitation or revoke it by ID. |
| `credentials(device, contact, expires, serial=None)` | Issues a client key pair. One SQL statement creates the authentication row on enrollment or records the presented and pending serials on renewal. Renewal clears confirmation flags and keeps the last presence report. |
| `enroll(request, context)` | Validates and consumes the invitation, inserts the paused device and issues its credentials within one database transaction. |
| `authenticate(context, refresh=False)` | Checks peer identity, serial, expiry, confirmation and reconnect state. Advances serial/timing or issues credentials on refresh. |
| `refresh(_request, context)` | Ignores the empty envelope and authenticates the client certificate in rotation mode. |
| `probe(device, kind, **params)` | Requests a tool check, directory listing or mapping challenge over heartbeats. |
| `stop_worker(device)` | Waits for shutdown acknowledgment from the current worker process. |
| `heartbeat(request, context)` | Validates telemetry, authenticates, delegates to `Queue.heartbeat`, merges timing into its reply. |
| `start()`, `stop()` | Start issues a server certificate and binds both secure listeners with their respective handlers. Stop gives each server two seconds of grace. |
