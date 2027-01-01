# 08 · Worker runtime, identity and discovery

[Contents](00_app_overview.md) · [Fleet protocol](07_fleet_protocol.md) · [CA flow](12_fleet_ca.md) · [Media execution](09_worker_media.md)

The Rust worker is a gRPC client, not a server. Its [three unary calls](07_fleet_protocol.md#rpcs) use a single protobuf string field. It needs neither a build script nor a protobuf compiler. See the [worker CLI](../README.md#worker-cli) for pairing and operation.

## Build footprint

[Cargo.toml](../worker/Cargo.toml) enables only Tonic's channel, Prost and TLS features. Release builds optimize for size, use LTO and one codegen unit, strip symbols and abort on panic. Release build dependencies also optimize for size. Development builds keep worker debug information but omit dependency symbols. The [plugin host](../inference/src/lib.rs) loads native backends at runtime; no model runtime is linked into the executable.

Compare like-for-like release builds using a **new, empty target directory** for each revision. On macOS or Linux, run from the repository root:

```sh
out=$(mktemp -d)
cargo build --locked --release --manifest-path worker/Cargo.toml --bin svt-worker --target-dir "$out"
wc -c "$out/release/svt-worker"
du -sh "$out"
```

The first size is the distributable executable. The second includes intermediate build artifacts. Do not delete an existing target directory to measure a clean build: it may contain the worker's identity.

## Process and job ownership

[main.rs](../worker/src/main.rs) owns one process lock and a map of active leases. A current-thread Tokio runtime drives gRPC and asynchronous child I/O. Hashing, directory probes and inventory discovery use the blocking pool. [Local inference](../worker/src/translation.rs) runs in a private child of the same executable, without opening the worker identity or connecting to the manager. Each task publishes its latest report over a watch channel, so heartbeats send current values rather than a backlog of events.

| Symbol | Responsibility |
| --- | --- |
| `main()` | Parses default/run, pair, state, reset, help, version and background mode. For run/pair, takes the lock, loads or obtains credentials and selects foreground or background execution. |
| `background(guard)` | Configures a detached `run` child with closed stdin and stdout, releases the lock for the child, spawns and prints its PID. Pairing happens before detaching. Only `--debug` keeps stderr attached. |
| `Report` | Serializable snapshot of lease, phase, active seconds, audio seconds, per-image timings for completed photo jobs, live FFmpeg metrics, optional [LLM dialogue](07_fleet_protocol.md#payloads), progress, detail and state. |
| `Monitor`, `Monitor::update(progress, detail)` | Producer-side report sender and suspension receiver. Update clamps progress to 0–100 and truncates detail to 4096 characters. |
| `Running`, `Running::stop()` | Owns the report receiver, task handle and cancellation sender. Stop cancels inference or aborts media and waits before cleaning lease-specific staging files. |
| `stop_jobs` | Drains active leases and unloads any cached inference process on disconnect timeout, shutdown or re-pairing. |
| `launch(lease, job, batch)` | Starts with a running report, dispatches to `media::execute` or the local translation batch, then publishes done at 100% or failed with error text. Returns the owning `Running`. |
| `InputCheck::start(request)`, `checksum` | Hash up to the first 3 MiB of each mapped input in order on the blocking pool. Reuse a 1 MiB buffer and stop if the receiver closes. Return the lease and SHA-256 list or a path-specific error. |
| `Reply` | Decodes flattened contact timing, optional job, local model retention, lease cancellations, suspension, shutdown, input checks, tool checks, directory listings and inventory refresh requests. |
| `run(auth, paired, detached)` | Maintains the client, collects reports and telemetry, renews on reconnect, updates cached state, retires acknowledged terminal/canceled leases, schedules fresh inventory and launches unseen leases. |

The loop ticks every 833 ms and skips missed ticks. A heartbeat exchange has a ten-second timeout. On transient errors it drops the connection and retries; after more than 15 seconds without contact on the error path it signals cancellation and aborts active tasks. The manager independently marks a worker offline after 12 seconds and requeues its work without spending retries. Ctrl+C, Unix SIGTERM and a confirmed remote stop from **More → Offline** cancel work and send an offline heartbeat before exit. Instant pause uses [child suspension](../worker/src/suspend.rs), leaving the heartbeat active. Missing registration prompts fresh pairing; rejected credentials stop the worker. A background process cannot read a new pairing token.

On macOS and Windows, [shared path resolution](../worker/src/shared_path.rs) accounts for mounts that expose different Unicode spellings (for example, NFC and NFD). If a component is missing, the worker looks for a unique canonically equivalent name in its parent directory. It does not guess between matches or follow a substitute symlink. This applies to input checks and execution, staging directories and mapping probes. Staging filenames and manager paths remain unchanged. Cancellation uses the same resolved targets as execution.

## Identity and local state

[identity.rs](../worker/src/identity.rs) stores files in `SVT_WORKER_DATA` (the container identity volume) or **beside the executable** by default. Keep this directory private and writable. `svt-worker.json` holds secrets, `svt-worker.state` is the status cache and `svt-worker.lock` guards process ownership. Workers do not create log files. Logging is off by default; `--debug` enables stderr diagnostics for this run, including detached and local inference children. The manager log level is independent.

| Symbol | Responsibility |
| --- | --- |
| `Client` | Wraps `Grpc<Channel>`. The shared `call` method waits for readiness, sends the unary request and returns the response string. |
| `Timing`, `Issued` | Timing is the last contact and expiry pair. Issued adds worker ID, client certificate and private key to those timestamps. |
| `Credentials`, `State` | Credentials stores host, TLS and mTLS ports, CA, IP and flattened issued data. State stores ID, printable status and timing separately. |
| `path(extension)` | Resolves the state directory and file named `svt-worker.<extension>`. |
| `lock()` | Attempts a nonblocking exclusive file lock. Returns an owning file, `None` if already held, or an I/O error. |
| `reset()` | Holds the process lock, lists existing credentials and status cache in the worker’s data directory, and deletes them only after `yes`. Does not parse credentials or contact the manager. The empty lock file stays in place. |
| `save(file, data, durable)` | Serializes JSON to a sibling temporary file, flushes, optionally syncs and persists it over the destination. |
| `connect(host, port, ca, identity)` | Resolves and tries addresses with five-second connection and RPC timeouts, pinned CA, fixed TLS server name and optional client identity. Returns client and connected IP. |

### Credentials methods

| Method | Responsibility |
| --- | --- |
| `load()` | Reads `svt-worker.json` from the selected worker data directory. Returns `None` when absent; malformed JSON is an error. |
| `pair(token, ports)` | Splits `code@address` and extracts the secret and CA from the code (`-` reads stdin), gathers inventory, enrolls over TLS and persists credentials and ports. `--port TLS,MTLS` overrides the defaults `33300,33301`. |
| `client()` | Opens the authenticated channel on the saved mTLS port and records the resolved IP in memory. |
| `renew()` | Calls Refresh, rejects a changed worker ID, replaces issued data and persists it. |
| `persist()` | Durably saves credentials and seeds the state cache as disconnected. |
| `timing()`, `last_timing()` | The first reads issued timestamps; the second uses the latest applicable state cache. |
| `record(status, timing)` | Writes the status cache without a durable sync. |
| `state()` | Uses cached state only for the same ID and a contact at least as recent as the issued data. |
| `show()` | Prints local details without connecting. Downgrades stale or unlocked “Connected” state. Its `formatted` closure renders HTTP dates or “Unknown” for zero. |

## Hardware and capabilities

[device.rs](../worker/src/device.rs) separates discovery used by dispatch from the faster file check requested from device settings.

| Function | Responsibility |
| --- | --- |
| `list_models(path)` | Lists non-hidden subdirectories and BIN/GGUF files, limiting the name budget to 256 KiB. On Windows, the root lists local drives. |
| `mapping_challenges(paths, id)` | Creates [mapping challenges](07_fleet_protocol.md#mapping-checks) on the blocking pool without overwriting files. After four seconds, removes leftovers that still contain the probe ID. |
| `inspect(program, args)` | Captures combined output up to 32768 characters with a ten-second timeout. Returns diagnostic text for launch failures or timeouts. |
| `gpu_info()` | Queries macOS system profiler, Windows CIM, or NVIDIA/PCI tools on other systems. |
| `memory_info()` | Collects physical memory details with system profiler, Windows CIM or lshw. |
| `executable(name)`, `whisper_files()` | Search PATH with the platform executable suffix and look for Whisper and ggml libraries beside the binary and in the neighboring lib directory. |
| `presence()` | Reports FFmpeg and Whisper file presence plus installed backend IDs in discovery order without loading plugins or executing tools. |
| `inventory(system)` | Collects tool versions, encoder list, Whisper options and components, hardware and loadable plugins. Advertises FFmpeg when libsvtav1 is listed, Whisper when FFmpeg and SRT support are detected, and GPU ability based on backend and GPU evidence plus the no-GPU switch. OpenVINO support and the encoder-device flag enable NPU selection. A [synthetic benchmark](14_eta_scheduling.md) measures SVT encoding time; no inference model is loaded. |
