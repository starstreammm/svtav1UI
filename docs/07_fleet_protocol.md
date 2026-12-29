# 07 · Fleet gRPC API and authentication

[Contents](00_app_overview.md) · [HTTP devices](04_manager_http.md#devices) · [Worker client](08_worker_runtime.md) · [CA flow](12_fleet_ca.md)

[fleet.proto](../fleet.proto) defines three unary calls on `svt.v5.Fleet`. Each request and response is an `Envelope` whose field 1, `json`, is a **string** containing JSON. [Python](../manager/fleet.py) uses protobuf `StringValue.value`. The [Rust client](../worker/src/identity.rs) uses Tonic's `ProstCodec<String, String>`, which encodes the same field. No bindings are generated: keep both sets of method paths in sync with the schema. The objects below describe the decoded string. Refresh sends an empty envelope.

## RPCs

Workers default to the ports below. For remapped ports, use `svt-worker pair TOKEN --port TLS,MTLS`. The [local test and debug manager](../README.md#local-manager-for-testing-and-debugging-only) listens on them directly. In the manager and AIO images, [nginx](../docker/nginx.conf) forwards TCP 33300 to loopback 38890 and TCP 33301 to loopback 38891. TLS terminates in [Fleet](../manager/fleet.py), not nginx. The HTTP `/web` prefix does not apply to gRPC method names.

| Method | Transport | Request | Successful response |
| --- | --- | --- | --- |
| `/svt.v5.Fleet/Enroll` | TLS, 33300 | `Enrollment` | Issued credentials; creates a paused device. |
| `/svt.v5.Fleet/Refresh` | mTLS, 33301 | Empty envelope | Replacement credentials for the same UUID. |
| `/svt.v5.Fleet/Heartbeat` | mTLS, 33301 | `Heartbeat` | Contact timing plus `cancel: string[]`, `recheck: boolean`, `suspend: boolean` and `job: assignment or null`. |

**Contact timing** is `{last_contact, expires}` in Unix seconds. **Issued credentials** add `id` (worker UUID), `cert` and `key` (PEM strings). Keep the response private. The inactivity deadline is separate from the certificate's X.509 validity.

## Payloads

[models.py](../manager/models.py) validates the following classes:

| Class | Decoded JSON fields |
| --- | --- |
| `Enrollment` | `code` (secret portion only) and `inventory: Inventory`. |
| `Inventory` | Strings `name, cpu, gpu, os, memory_info` (last defaults to empty), integer `cores`, positive total `memory` bytes, string maps `tools` and `plugins`, booleans `ffmpeg, whisper, whisper_gpu, whisper_npu`, numeric `benchmark_seconds` (zero if unavailable). Here `cpu` is the CPU model. |
| `ToolPresence` | Booleans `ffmpeg`, `whisper` and list of plugin names `llm`. File presence only. |
| `Report` | String `lease`, `phase` (video/photo/audio/whisper/llm), phase-active `seconds`, prior `audio_seconds` for recognition, `photo_seconds` for completed photo jobs, numeric phase `progress` (0–100), `detail` (up to 4096 characters), `state` (`running`, `done` or `failed`). |
| `Heartbeat` | Optional `background` (`-d`) and `offline` (shutdown) flags, optional `check` and `ls` responses, optional nullable `inventory`, numeric `cpu` usage (0–100), integer `memory` used (bytes ≥ 0), `input_check` (below), `reports` array of zero to two reports. `unique_reports()` rejects duplicate leases. |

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
- `targets`: translated staging paths, one per photo or one for the entire job. Write **only** to these, never to the final `output`.
- `config`: device settings without `rules` or `mode`. GPU/NPU use requires both inventory support and opt-in.
- `translator`: current recognition and generation settings without `llm_key`, `llm_type` or `default_worker_id`.

## Input checks

Before sending an assignment, the manager replies with `job: null` and `input_check: {lease, paths}`. These are the translated input paths in assignment order, including a one-element list for local translation. Both hosts stream the files through SHA-256 off the heartbeat loop. The worker sends `input_check: null` while idle or hashing, then `{lease, sha256: [lowercase hex digests]}` or `{lease, error}` in that field. Omitting the field on a normal heartbeat indicates an outdated worker.

Repeated requests for the same lease reuse the worker's result. The manager accepts results only from the assigned worker for the active lease. It releases the stored assignment only when every digest matches. An input error, missing checksum, mismatch or unsupported worker sends the task directly to Failed. When a reply stops requesting the check, the worker drops it.

## Worker controls

**Settings → Check** sends `check: {id}` in the next heartbeat reply. The worker responds with `check: {id, presence: ToolPresence}` or `check: {id, error}`. The manager matches the authenticated device and request ID and times out after ten seconds. This check does not replace the full inventory or change dispatch.

**Stop worker** sends `stop: true` instead of assigning work to a background worker. Only a worker launched with `-d` honors it. The worker cancels active jobs, sends an offline heartbeat and exits. A certificate refresh cancels a pending stop so it cannot affect a later run.

## Worker model browsing

While a model picker request is pending, the manager includes `ls: {id, path}` in the selected worker’s heartbeat reply, including during the setup pause. The worker lists one directory off the heartbeat thread and immediately sends a heartbeat with `ls: {id, dir, file, error?}`. Only non-hidden directory names and BIN/GGUF filenames are returned, never file contents. On Windows, `/` lists drives. The manager matches the authenticated worker and request ID, discards late responses and times out after ten seconds.

## Heartbeat reconciliation

1. Save utilization and optional inventory. A fresh inventory clears the recheck request. Rechecks run when idle and suppress new claims until inventory arrives.
2. Match reports to this worker's running leases. Unknown leases go in `cancel`. Ignore reports already being finalized. Apply progress, fail or start asynchronous publication. A cancellation list suppresses assignment in that reply.
3. Determine eligibility: `ffmpeg` enables video and image; `whisper` plus a configured ASR path enables recognition; local translation requires a configured model and the chosen backend in `plugins`. A worker can take translations pinned to its ID. Only the default worker can claim unpinned translations.
4. Re-send an unreported outstanding lease rather than claiming a duplicate. Recover unacknowledged work on pause or a fresh worker inventory. Otherwise claim at most one new job subject to [slot rules](14_eta_scheduling.md).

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
| `refresh(request, context)` | Invokes authentication in rotation mode. |
| `probe(device, kind, **params)` | Requests a tool check or directory listing over heartbeats. |
| `stop_worker(device)` | Waits for shutdown acknowledgment from the current background worker. |
| `heartbeat(request, context)` | Validates telemetry, authenticates, delegates to `Queue.heartbeat`, merges timing into its reply. |
| `start()`, `stop()` | Start issues a server certificate and binds both secure listeners with their respective handlers. Stop gives each server two seconds of grace. |
