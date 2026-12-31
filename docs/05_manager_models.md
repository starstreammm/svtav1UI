# 05 · Manager models and media probes

[Contents](00_app_overview.md) · [HTTP API](04_manager_http.md) · [Worker execution](09_worker_media.md)

[models.py](../manager/models.py) defines Pydantic request and protocol models. Paths cross the wire as strings. Fields below are required unless a default is given. Numeric ranges are inclusive unless noted. [const.py](../manager/const.py) supplies `VERSION`, the private `DATA_PATH`, the suffix lists `ImageSuffixs` and `VideoSuffixs`, the codec-to-bitrate multiplier map `Codec`, and the `Language` literal:

`en, ja, zh, zh-CN, zh-TW, ko, fr, de, es, it, ru, pt, ar, th, vi`.

## Media and submission models

| Class | Fields and purpose |
| --- | --- |
| `ApiPath` | Directory listing: `dir` and `file` are arrays of names, not full paths. |
| `ApiSort` | Reorder a waiting integer `uid` between optional preceding `last` and following `next` integer UIDs (both default null). |
| `ImageInfo` | Probed media fields: `path`, integer `size` (bytes), `width` and `height` (pixels), strings `sar` (sample aspect ratio), `pix_fmt`, `color_space`, `color_transfer`, `color_primaries`. |
| `ImageInfoForTask` | Extends `ImageInfo` with `output_name` (stem), `sar_fix`, `output_pix_fmt`, `zscale` and optional `rotate` (null or integer 0–6). Carries per-photo edits. |
| `ImageTranscodeArgs` | Batch-wide integer `crf` (0–63) and `cpu_used` (0–12). The worker uses these arguments, not the corresponding settings defaults. |
| `ImageTaskInfo` | `type="photo"`, `input: ImageInfoForTask[]`, output directory `output`, `args: ImageTranscodeArgs`, `settings: TranscodeSettings`. |
| `VideoInfo` | Same base fields as `ImageInfo` plus `codec`, integer `bit_rate` and `audio_bit_rate` (bits/s), `frame_rate` (frames/s), finite positive `duration` (seconds). A separate model, not an image subclass. |
| `VideoTranscodeArgs` | Required `pix_fmt`, `zscale`, nonnegative integer `video_br` and `audio_br` (bits/s). Defaults: `sar_fix=""`, `rotate=null` (0–6), `trim_start=0`, `trim_end=0` (strict nonnegative integer seconds), `subtitle=null`, `tran=null` (languages), `tran_inmediate=false` (prioritize chained translation; spelling is intentional on the wire). |
| `VideoTaskInfo` | Required `type`: `video`, `whisper`, `whisper_video`, `whisper_llm` or `whisper_video_llm`. Ordered `input: VideoInfo[]`, destination `output`, `args: VideoTranscodeArgs`, `settings: TranscodeSettings`. Also used for Whisper-only jobs. |
| `LLMTranslateArgs` | Source `original` and target `destination`, both `Language`. |
| `LLMTaskInfo` | `type="llm"` by default. SRT paths `input` and `output`, plus `args: LLMTranslateArgs`, optional `worker_id` (null for the default worker) and optional `overwrite` (null uses the manager default at submission). No embedded transcode settings. |
| `Message` | One prompt entry: `role` is `system`, `user` or `assistant`; `content` is a string. |

Video and photo submissions accept nullable `transcode_worker_id`. Videos also accept `whisper_worker_id` and `llm_worker_id`. Each explicit ID must match an enabled stage and a configured worker with that capability. Null media IDs allow any eligible worker; null translation IDs use the default when translation enters its queue.

`VideoInfo.validate_audio_bit_rate(v)` caps rates above 256000 and raises positive rates below 128000 to 128000. Zero represents missing audio. `VideoTaskInfo.validate_pipeline()` matches languages and bitrate to the requested stages and checks that the sum of the clip durations exceeds the combined start and end trims.

## Settings

`SystemSettings.log_level` sets the [manager logging threshold](../README.md#manager-logs) for files and stdout: `ERROR` (default), `WARNING`, `INFO` or `DEBUG`. It takes effect on save and is restored at startup.

`SystemSettings.expiry_hours` is the certificate inactivity limit for all workers (integer hours, 1–8760, default 720). It is not part of task or device settings. `prefix_mode` (default `longest first`, or `manual`) and `hidden_prefixes` (default empty) use worker prefix matching on task-list directories only. Each entry has `mode` and `find`, without replacement. The manager strips one matching prefix, never the filename. A fully hidden folder displays as `.`.

`TranscodeSettings` supplies media defaults and the per-job overwrite, deletion and retry policy.

| Field | Default | Meaning / range |
| --- | --- | --- |
| `overwrite`, `delete_source` | false, true | Overwriting is disabled. Successful video and photo jobs remove eligible sources by default. |
| `retry` | 3 | Additional attempts, 0–8. Media jobs retry the task. Translation uses the System value per missing cue, not per file. |
| `preset`, `max_bitrate_mb` | 6, 88.8 | Video preset 0–12 and bitrate ceiling 0.1–338 Mbit/s. |
| `overshoot_pct`, `undershoot_pct` | 100, 10 | Rate-control percentages, each 0–100. |
| `minsection_pct`, `maxsection_pct` | 80, 6000 | Section limits, 0–100 and 0–10000 respectively. |
| `keyint`, `lookahead`, `scd` | `"6s"`, 120, true | Keyframe interval (digits with optional `s`), lookahead 0–120, scene-change detection. |
| `crf`, `cpu_used` | 6, 3 | Photo quality 0–63 and speed preset 0–12. |

`WhisperSettings` controls recognition. `TranslatorSettings` inherits **all** of those fields and adds translation controls. Both groups travel through the same settings endpoint.

| Group | Field | Default | Meaning / range |
| --- | --- | --- | --- |
| Whisper | `max_length_segment`, `max_context` | 38, −1 | Segment length 10–100; context −1–5120. |
| Whisper | `voice_temperature`, `no_speech_threshold` | 0, 0.5 | Recognition temperature and silence threshold, each 0–1. |
| Whisper | `entropy_thold`, `logprob_thold` | 2.3, −1 | Entropy 0–8; log probability −8–0. |
| Whisper | `suppress_nst`, `no_fallback` | false, false | Suppress non-speech tokens; disable fallback. |
| VAD | `voice_speech_duration`, `voice_minimum_silence_duration` | 30, 300 | Minimum speech 0–300 ms and silence 0–1000 ms. Applied with a VAD model. |
| VAD | `voice_threshold` | 0.63 | Speech threshold 0–1. |
| Translation | `default_worker_id` | null | The manager selects the first configured LLM worker when there is no valid default. Going offline or pausing does not clear it. |
| Translation | `llm_type`, `llm_key` | `openai-api`, null | A configured connection adds the `manager` worker. The provider connection string is manager-only. |
| Translation | `max_tokens`, `max_input` | 8000, 330 | Generation limit 500–32000 tokens and batch character budget 30–8000. A single cue is not split to fit. |
| Translation | `prompt` | One system message | The default and WebUI Reset request one plain-text `[index] text` line per cue. Startup leaves saved prompts unchanged. |
| Translation | `temperature` | 0.13 | Generation temperature 0–2. |

## Devices and path rewriting

`DeviceSettings` defaults to empty strings for `alias`, `asr_model`, `vad_model`, `llm_model` and `backend`; `whisper_device="cpu"` (also `gpu` or `npu`), `mode="longest first"`, `rules=[]`. An empty `alias` displays the worker’s hostname. Model paths belong to the worker. The pause flag is stored separately.

`llm_busy` defaults to null (off). Example: `{"start":"22:00","end":"07:00","zone":"Asia/Shanghai"}`. Times are distinct 24-hour `HH:MM` values in the saved IANA time zone. Start is inclusive, end exclusive; an earlier end falls on the next day. This window only blocks loading a local model.

`Rule` requires `find` (1–1024 characters) and `replace`. Its `mode` defaults to `normal` (literal prefix) or can be `regular` (Python regex). `Rule.validate_pattern()` rejects slash-delimited global patterns and checks regex and replacement syntax.

`DeviceSettings.translate(path)` matches at the beginning only. It replaces the longest matched prefix, retaining the first rule on ties, or stops at the first match in `manual` mode. No match returns the original string. For example, this JSON rule maps `/mnt/shows/a.mkv` to `/Volumes/shows/a.mkv`:

```json
{
    "mode": "regular",
    "find": "^/mnt/([^/]+)/",
    "replace": "/Volumes/\\1/"
}
```

`VirtualDeviceSettings` requires a nonempty `alias` and `model` plus an HTTP(S) `base_url`. `validate_base_url()` rejects credentials, queries and fragments in that URL. The manager requires a printable ASCII `api_key` without spaces on creation or a URL change. When editing the same provider, an empty key keeps the saved secret. The manager exposes only the alias, URL and model in the returned configuration.

The remaining models, `ToolPresence`, `Inventory`, `Enrollment`, `Report` and `Heartbeat` (including `unique_reports`), are specified in the [Fleet reference](07_fleet_protocol.md).

## Probe API

[probe.py](../manager/probe.py) separates publication checks from the editor defaults. `Queue.finish` calls `await probe(path)` on staged media. The HTTP handlers use `probe_task` and `probe_batch` to include editable fields.

| Symbol | Responsibility |
| --- | --- |
| `probe(path)` | Checks the file and suffix, runs FFprobe and returns `VideoInfo` or `ImageInfo`. Reads the first video and audio streams. Cancelling the coroutine stops and awaits the child process. |
| `probe_task(path)` | Returns a `VideoTaskSpawnResponse` containing `info` and `args` for a video or an `ImageInfoForTask` with the output stem and filter defaults for a photo. |
| `probe_batch(path, kind)` | Selects non-hidden matching files in one directory, sorts them naturally using pinyin keys and runs up to three probes at once. Results retain file order. |
| `multivideo_args(infos)` | Requires at least one clip and matching color metadata, dimensions, frame rate, sample aspect ratio, codec and pixel format. |
| `video_args(infos, tolerance)` | Compares the highest reported stream bitrate with the mean of file bits per second minus audio bitrate. Uses the reported rate within 13% for a single probe or 15% for the multi-input endpoint. Applies the codec multiplier and takes the highest audio rate. |
| `svt_format(pix_fmt)` | Chooses `yuv420p10le` for higher-depth format markers and `yuv420p` otherwise. |
| `sar_fix(sar)` | Produces an even-dimension scale expression for non-square samples or an empty string for ordinary and unspecified ratios. |
| `zscale(info)` | Fills missing color inputs and selects TV range for video or full range for photos. HDR targets BT.2020/PQ. SDR targets BT.709 with an sRGB transfer for photos. |

Video probes require a supported codec, frame rate and positive duration. The container duration supplies a missing stream duration. Missing audio gives a bitrate of zero and an audio stream without a usable rate defaults to 128000 bits/s. Photos require dimensions. AVIF inputs and staged AVIF outputs require an AV1 stream. The queue also checks that staged MP4 video is AV1 before publication.
