# 10 · Local inference and plugin ABI

[Contents](00_app_overview.md) · [Worker execution](09_worker_media.md) · [Provider alternative](06_manager_queue.md#manager-only-provider-client)

The worker links the [Rust host](../inference/src/lib.rs), not the model runtimes. [build.sh](../inference/build.sh) builds a backend into `inference/plugins`. Choose `llama` for llama.cpp or `mlx` to download the matching precompiled Metal shader and build the MLX plugin with SwiftPM. Both backends run inference locally. See [build prerequisites](../README.md#inference-plugins). Install only trusted native code: discovery loads libraries into the worker process.

## Installing a release plugin

The [release archives](13_deployment.md#native-release-archives) are separate from the worker executable. **No Docker image bundles an inference backend or Whisper.** For native local translation:

1. Choose the archive matching the worker's release, OS and architecture. llama.cpp ships as `libsvt_llama.so` on Linux, `svt_llama.dll` on Windows and `libsvt_llama.dylib` on macOS. MLX ships only for Apple silicon.
2. Extract the files **beside the worker executable**. For MLX, run `sh download-mlx-metallib.sh` there on the Mac that will run the worker. The included [downloader](../inference/download-mlx-metallib.sh) selects a pinned MLX Metal wheel for the host OS, verifies its SHA-256 and extracts `mlx.metallib` and `MLX-LICENSE` alongside `libsvt_mlx.dylib`.
3. Launch the worker from any directory. Open **Device → More → Settings → Local inference**. If both libraries load, the manager offers both `llama` and `mlx`. Select one and set a worker-local GGUF file for llama.cpp or an MLX model directory with tokenizer and weights. Model files are not in the release archives.

## Host reference

The [worker](../worker/src/translation.rs) runs the host in a child process for each local translation batch. When the batch ends, the worker closes the input pipe so the child drops its model and exits, releasing backend memory caches too. It forces exit if unloading takes more than 500 ms. Cancelling active inference terminates the child immediately rather than waiting for a token callback. The main worker stays online for more work unless stopped.

| Symbol | Responsibility |
| --- | --- |
| `plugin_files()` | Checks the platform filenames beside the running worker executable. Yields available backend IDs and absolute paths in order (llama, then MLX) without loading libraries. |
| `Plugin`, `Plugin::open(path)` | Holds the live library, build description and function pointers. Opening checks ABI version 1, reads the description and resolves the required symbols. |
| `discover()` | Opens uncached candidates, logs and skips failures, and returns backend → description for currently discovered plugins. The mutex-protected `PLUGINS` cache keeps loaded libraries alive for the process lifetime. Restart after replacing one. |
| `Handle`, `Emit` | Raw opaque pointer and C-compatible streaming callback type used at the FFI boundary. |
| `Model`, `Model::drop()` | Owns one handle and a reference to the cached plugin. Drop unloads the handle, not the library. |
| `Model::check(status)` | Converts nonzero status to an error by copying the plugin's error text. |
| `Model::generate(messages, cancelled, preview)` | Encodes chat messages as a JSON C string and calls the blocking generator. The `emit` callback accumulates bytes and periodically previews complete UTF-8 text. Cancellation returns zero. The final answer is decoded in full. |
| `translate(cached, job, cancelled, before_load, progress, dialogue)` | Reports the current user message and answer for each batch or retry. Reads one SRT, reuses the batch’s handle only for the same plugin and model path, configures generation for this job and creates a new staged SRT. A different model is unloaded before its replacement loads. Only a cache miss calls `before_load` for [manager permission](07_fleet_protocol.md#local-model-loads). Failed generation drops the handle. Ending the batch releases it before media runs. |

The SRT reader normalizes CRLF, strips a leading BOM, splits cues into ID, timing and body, and joins multiline bodies with spaces. The host prefixes each body with its one-based position in the file and batches whole `[index] text` lines by `max_input` characters. The plugin receives the configured messages and a translation instruction with those lines, not the subtitle file or provider key.

As with [provider translation](06_manager_queue.md#manager-only-provider-client), the host matches the first nonblank result per requested index, not by response order. It retries each missing cue alone with its original index up to `translator.retry` more times, then omits it. Retained cues keep their original SRT order, IDs and timestamps. The host checks cancellation before each request and before writing. If no cues translate, it fails without writing an empty file.

## C ABI v1

[svt.h](../inference/svt.h) is the authoritative C declaration. Calls on a handle are serial except for cancellation. Strings are UTF-8. Status-returning operations use zero for success, nonzero for failure. Copy the error before the next operation. The Swift column names the equivalent exported implementation in [Bridge.swift](../inference/mlx/Sources/SVTMLX/Bridge.swift); the [Rust backend](../inference/llama/src/lib.rs) uses the C names directly.

| C symbol | Swift | Contract |
| --- | --- | --- |
| `svt_abi()` | `abi()` | Returns unsigned ABI version 1. |
| `svt_info()` | `info()` | Returns static build/component description. |
| `svt_create()` | `create()` | Allocates an opaque model handle. The host rejects null. |
| `svt_load(model, path)` | `load` | Loads a local GGUF file or MLX model directory; returns status. |
| `svt_configure(model, max_tokens, temperature)` | `configure` | Sets generation limits. Both backends accept 1–32000 tokens and temperature 0–2; HTTP settings impose a higher minimum token count. |
| `svt_generate(model, prompt, emit, context)` | `generate` | Takes a JSON array of role/content messages. Blocks until all callbacks finish and returns status. No caller pointers may be retained after return. |
| `svt_emit(context, bytes, count)` | `Emit` | Callback type, not a library export. Consume or copy the bytes immediately. Chunks may split UTF-8 sequences. Return zero to stop, nonzero to continue. |
| `svt_cancel(model)` | `cancel` | Requests cooperative cancellation; do not release the handle while generation is active. |
| `svt_error(model)` | `lastError` | Returns model-owned error text after failure. |
| `svt_unload(model)` | `unload` | Releases the handle and model resources exactly once. |

## Backend internals

Both plugins set `enable_thinking` to `false` for every translation batch and cue retry. MLX passes it through the chat session's template context. The llama.cpp C template API cannot pass variables, so the plugin renders GGUF templates that reference this flag with MiniJinja and keeps the built-in formatter for other templates. Models without a thinking switch may still reason.

**llama.cpp:** `State` holds the optional model/backend, generation parameters and last C error string. `Handle` protects state with a mutex and exposes a separate atomic cancellation flag. `Handle::call(f)` serializes operations and translates errors or caught panics into status −1 and stored text. `Emit` is the backend's callback alias.

`svt_load` initializes the backend as needed. `svt_generate` applies the GGUF chat template, tokenizes, limits context to the training window, decodes prompt batches of up to 512 tokens and streams sampled token pieces. Zero temperature uses greedy sampling. End-of-generation succeeds; cancellation or running out of context before the end returns an error.

**MLX:** `Message` decodes role and content. `BridgeError` distinguishes invalid parameters, missing model and invalid role. The private `Model` owns the model container, generation parameters, error buffer and lock-protected task. `model(raw)` borrows that object from the opaque retained pointer.

| Swift member | Responsibility |
| --- | --- |
| `Model.fail(_:)` | Replaces the allocated error text and returns −1. |
| `Model.perform(_:)` | Runs asynchronous work in a detached task, waits with a semaphore for synchronous ABI completion, records errors and clears the task slot. |
| `Model.cancel()` | Reads the task under lock and requests cancellation. |
| `Model.deinit` | Frees the error buffer when the retained model is released. |

Swift `load` uses the local directory and tokenizer loader. `generate` validates chat roles, creates a session, streams UTF-8 chunks and stops on task cancellation or a zero callback result.
