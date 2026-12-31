# 11 · API walkthrough: from probe to published subtitle

[Contents](00_app_overview.md) · [HTTP API](04_manager_http.md) · [Field reference](05_manager_models.md) · [Fleet gRPC](07_fleet_protocol.md)

This example follows one video from the browser to a worker and back. The paths, numbers and lease are illustrative. Use the actual probe response and manager settings for a real submission. The browser uses HTTP; only the worker sends Fleet messages.

**Before starting:** The [Docker images](15_ffmpeg.md) provide FFprobe on the manager and FFmpeg on the worker, but no Whisper or local inference backend. For this full chain, pair a native worker with FFmpeg, `whisper-cli` and an ASR model. Configure either a local translation plugin and model or the manager's API provider. Extraction and recognition stay together; subsequent stages can use other workers.

## 1. Choose a file and prepare the job

Suppose the manager sees `/media/film.mkv`, but a worker mounts the same files at `/Volumes/NAS/`. Give that worker a normal prefix rule with `find=/media/` and `replace=/Volumes/NAS/`. **Keep the manager path in the HTTP body.** The worker's Whisper model path is local and is not rewritten.

1. `GET /web/health` describes configured capabilities. A null `functions.video` does not guarantee an available worker. `GET /web/devices` shows online, pause and inventory state.
2. `GET /web/task/spawn?path=%2Fmedia%2Ffilm.mkv` returns `{info, args}`. Put `info` inside the input array and copy `args` before applying edits. For concatenation, first post an array of the `info` records to `POST /web/task/spwan/multi`.
3. Read `GET /web/settings/transcode` and include the result as `settings`. Passing `{}` instead would apply the model defaults, not necessarily the preferences saved on this manager.

Here is a complete example body for `POST /web/task/submit?priority=false`. The arguments request English transcription, then MP4 encoding and French translation. This example overrides the retry count and leaves the other transcode settings at their model defaults.

```json
{
    "type": "whisper_video_llm",
    "input": [
        {
            "path": "/media/film.mkv",
            "size": 75000000,
            "codec": "h264",
            "width": 1920,
            "height": 1080,
            "sar": "1:1",
            "pix_fmt": "yuv420p",
            "color_space": "bt709",
            "color_transfer": "bt709",
            "color_primaries": "bt709",
            "bit_rate": 4872000,
            "frame_rate": 24,
            "duration": 120,
            "audio_bit_rate": 128000
        }
    ],
    "output": "/media/film.mp4",
    "args": {
        "pix_fmt": "yuv420p",
        "zscale": "zscale=matrixin=bt709:transferin=bt709:primariesin=bt709:range=tv:matrix=bt709:transfer=bt709:primaries=bt709",
        "video_br": 3166800,
        "audio_br": 128000,
        "subtitle": "en",
        "tran": "fr",
        "tran_inmediate": false
    },
    "settings": {
        "retry": 2,
        "overwrite": false,
        "delete_source": false
    }
}
```

The response is an integer, for example `42`. It identifies the recognition row. Find the separate video UID in `GET /web/task/waiting`. To edit recognition, send its stage body (`whisper_llm` here) to `POST /web/task/submit?update=42`. Do not submit without `update` to edit an existing row. Once claimed, it is no longer editable through this route.

## 2. Identify the next eligible worker

[The scheduler](14_eta_scheduling.md) considers the whole available fleet. It prefers a free accelerator for recognition. Extraction requires an idle CPU lane. The matching video can start on another worker immediately, or share this worker after GPU or NPU recognition begins.

`POST /web/devices/{device}/check` requests a presence report over the worker’s heartbeat. For example, the following HTTP response says files were found; it does not assert that FFmpeg includes libsvtav1 or that a plugin can load a model.

```json
{
    "ffmpeg": true,
    "whisper": false,
    "llm": ["llama"]
}
```

## 3. Report an attempt

During **Checking inputs**, the worker receives only the lease and mapped input paths in `input_check`, not an executable job. Both hosts hash up to the first 3 MiB of each file in order. Only [matching checksums](07_fleet_protocol.md#input-checks) release the assignment. For the video job the first staging target might be `/Volumes/NAS/svt-734aac5d6bbc44a1bb723bde13c00d11-0.part.mp4`. The manager sees the same file under `/media/`. The worker must not write the final `film.mp4` directly.

The following request and response are the decoded **string contents** of the two `Envelope.json` fields, not literal protobuf messages. The worker is encoding and has already supplied its inventory.

```json
{
    "cpu": 61.5,
    "memory": 4294967296,
    "input_check": null,
    "reports": [
        {
            "lease": "734aac5d6bbc44a1bb723bde13c00d11",
            "phase": "video",
            "seconds": 45,
            "progress": 37.2,
            "detail": "24 fps · 1x · 3168 kbits/s",
            "state": "running"
        }
    ]
}
```

Example response with no assignment:

```json
{
    "last_contact": 1800000000,
    "expires": 1802592000,
    "cancel": [],
    "recheck": false,
    "suspend": false,
    "job": null
}
```

The empty `cancel` list lets the job continue. `job: null` means no additional assignment, not that the current one has been cancelled. If the connection drops and the same lease returns, do not start a second copy.

## 4. Distinguish progress from publication

| Observation | Interpretation |
| --- | --- |
| `GET /web/dashboard` shows 100% and “Checking output” | The manager is validating the staged file. It has not yet committed the completed result. |
| `GET /web/task/completed` shows video output `/media/film.mp4` | The encode was published independently of recognition. |
| The Whisper result contains `/media/film.en.srt` | Recognition finished. Look for the new translation under `GET /web/task/waiting/llm` or in the dashboard. |
| The LLM result contains `/media/film.fr.srt` | The final subtitle was published. Each completed stage has its own UID, executing worker and finish timestamp. |

If a stage fails, inspect `GET /web/task/failed` for the error list and compare the manager and worker paths. An automatic retry keeps the UID but changes the lease. A linked manual retry uses `retry_uid` to keep the same UID and group. A standalone resubmission creates a new UID. A failed translation does not imply that the earlier MP4 or English SRT must be regenerated.

## 5. Recover a disconnected worker

| What you observe | What to do |
| --- | --- |
| Offline, no confirmation request | Read `svt-worker state`. Check the saved IP, port, last contact and whether a process is running. The state command is local, not a connectivity probe. |
| `FAILED_PRECONDITION` and a pending request | Confirm the recognized device on the Device page. The running worker retries renewal; keep the existing UUID and configuration. |
| `NOT_FOUND` from an authenticated call | The manager has no record. Pair using a new one-time key. Review the new paused device's paths and models before resuming. |
| A new CA or invalid underlying TLS certificate | The connection can fail before any Fleet status is returned. Pair explicitly using an invitation from the trusted manager. |
| Online but no assignments | Check device pause, required model paths, capability inventory and compatible slots. **Confirm** and **Resume** have different effects. |
