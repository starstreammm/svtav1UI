# 09 · Worker media execution

[Contents](00_app_overview.md) · [Task models](05_manager_models.md) · [Local translation](10_inference_plugins.md)

[media.rs](../worker/src/media.rs) receives a decoded [assignment](07_fleet_protocol.md#payloads) and a `Monitor`. It writes to `targets` on shared storage and returns a Rust `Result<()>`. Success means the manager can begin [publication checks](06_manager_queue.md#what-done-means). Worker code does not publish final names or delete inputs.

## Function reference

| Function | Responsibility |
| --- | --- |
| `execute(job, monitor)` | Requires a first target, dispatches by kind, and checks photo target count. Local translations go to [Batch::translate](../worker/src/translation.rs) instead. Missing data and unknown kinds return errors. |
| `text(data, key)` | Extracts a required string from JSON with the field name in the error. |
| `filter(options)` | Validates scale, color and output format, then builds the ordered video or photo filter chain below. |
| `ffmpeg()` | Creates a noninteractive FFmpeg command with error-only logging, no overwrite and machine-readable progress on stdout. |
| `run(cmd, monitor, duration)` | Spawns a kill-on-drop child and drains both streams concurrently. A positive duration converts FFmpeg output time to phase percent and reports the available [live metrics](07_fleet_protocol.md#payloads) at each progress boundary. Whisper reports percent on stderr. Photo progress advances between files. A nonzero exit includes recent stderr. |
| `video(job, monitor, target, whisper)` | Builds an ordered concat graph, trims the combined timeline and either encodes MP4 or extracts temporary audio before calling `transcribe`. Rejects a nonpositive remaining duration. |
| `transcribe(job, monitor, audio, target)` | Invokes whisper-cli with an ASR model, optional VAD, recognition options and a target stem (strips `.srt`). Uses the language before the first hyphen, e.g. `zh-CN` becomes `zh`. |

## Processing by kind

- **Video:** normalize the first audio stream of each clip to 48 kHz stereo, synthesizing silence for clips with zero audio bitrate. Concatenate in input order, apply the video filters and remove `trim_start` and `trim_end` seconds from the combined duration. Encode libsvtav1 with `rc=1`, preset, section limits, overshoot, undershoot, lookahead, key interval and scene detection. Video rate is the smaller of `video_br` and `max_bitrate_mb × 1,000,000`. AAC uses at least 128000 bits/s. MP4 uses fast start.
- **Whisper:** concatenate audio only and extract mono 16 kHz signed 16-bit PCM in a temporary WAV. Report audio and recognition as separate 0–100% phases on the same lease. CPU uses `-ng`, GPU uses the configured build default, and NPU uses `-ng -oved NPU` with an OpenVINO-enabled build and matching encoder.
- **Photo:** process one file at a time in input order, mapping index to target. Encode one frame with libsvtav1, `avif=1`, `args.cpu_used` as preset and `args.crf`. Measure active time for each FFmpeg invocation separately, excluding pauses. Send progress and cumulative active time at image boundaries, then report the ordered list of individual durations on success.
- **LLM:** one child process owns the model across consecutive translations. The worker holds the exclusive permit until that process exits. It sends assignments over stdin and receives progress, dialogue and results over stdout. Cancellation terminates the child even during loading or before the first token, then waits for exit before staging cleanup. The manager handles provider-based jobs separately.

## Filter order and orientation

Apply optional `sar_fix` scale, pad to even dimensions, rotate/flip, set SAR to 1, apply `zscale`, then choose `output_pix_fmt` for photos or `pix_fmt` for video. Only `yuv420p` and `yuv420p10le` are accepted. Use the [probe defaults](05_manager_models.md#probe-api) rather than supplying arbitrary filter graphs.

| `rotate` | FFmpeg transformation |
| --- | --- |
| null | No additional transform. |
| 0–3 | Corresponding numeric `transpose` mode. |
| 4 / 5 / 6 | Horizontal flip / vertical flip / both flips. |

## Whisper argument mapping

| Settings field(s) | CLI flag(s), in order |
| --- | --- |
| `asr_model`, `subtitle` | `-m`, `-l` |
| `voice_temperature`, `max_length_segment`, `no_speech_threshold` | `-tp`, `-ml`, `-nth` |
| `entropy_thold`, `logprob_thold`, `max_context` | `-et`, `-lpt`, `-mc` |
| `suppress_nst`, `no_fallback` | Optional `-sns`, `-nf` |
| `vad_model` | Nonempty path enables `--vad -vm <path>` and the three values below. |
| `voice_speech_duration`, `voice_minimum_silence_duration`, `voice_threshold` | `-vmsd`, `-vsd`, `-vt` |
