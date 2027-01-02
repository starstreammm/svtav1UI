# ETA and scheduling

[Contents](00_app_overview.md) · [Queue](06_manager_queue.md) · [Worker telemetry](07_fleet_protocol.md)

## How to read an ETA

[The Python manager](../manager/eta.py) owns feature extraction, fitting, calibration, inference and progress smoothing. Workers report measurements, not predictions. The waiting API field `eta` is **processing time**, not a promised wall-clock completion time: it excludes queueing, verification and publication. It uses the smallest eligible estimate (configured workers if none are online). Combined submissions have separate video and recognition forecasts. Translation is estimated separately when its SRT becomes available.

The waiting API returns `estimated_finish` as seconds until the current UID finishes under the same provisional placements used for dispatch, including remaining work and queued jobs on that lane. The WebUI adds this interval to the time the group’s forecast arrived. Updates to other groups do not move that finish. The manager plans both queues together because they can share workers, but streams changes only for the requested queue. A blocked dependency, unavailable worker, missing phase estimate or unknown lane release can leave this interval null. Checks, publication and future child UIDs are not part of this forecast. The dashboard shows remaining time for the current lease, including pending recognition during audio extraction. Zero means unknown and displays as a dash.

## History and training arguments

A successful lease contributes one observation per applicable phase, except that photo encoding contributes **one observation per image**. Audio and CPU Whisper are distinct observations. A worker reports active phase seconds excluding suspension; API translation is timed by the manager. Failed, canceled and recovered attempts do not train. Accelerator recognition has no global model and does not pollute CPU samples.

SQLite `model_history` stores family, model scope (`provider`: LLM fingerprint, empty for all media), worker ID, numeric features in the order below, elapsed seconds and work units. No paths, subtitle text, prompts, credentials, or result objects. Clearing Completed or Failed leaves this table and `eta_models` intact.

| Family | Work units | Predictors in column order |
| --- | --- | --- |
| `svtav1` | Trimmed seconds × first input fps (at least 1 fps) | Frames, mean input pixels per frame, total input bytes, requested video bitrate (bit/s), preset, lookahead, 10-bit output flag, benchmark fps |
| `svtav1-photo` | Pixels in one image (minimum 1) | Input width, input height, input bytes, CRF, cpu_used, benchmark fps |
| `audio` | Trimmed seconds | Trimmed seconds, clip count, total input bytes, maximum audio bitrate (bit/s), benchmark fps |
| `whisper-cpu` | Trimmed seconds | Trimmed seconds, max_context, max_length_segment, VAD enabled flag |
| `llm` | SRT bytes (minimum 1) | SRT bytes, max_input, max_tokens, temperature |

Each photo task remains one lease. For each candidate worker, the manager predicts each image independently using that worker’s benchmark and calibration, then computes **task seconds = sum of predicted image seconds**. The scheduler compares those totals, not the fastest worker for each image. The same sum applies to benchmark fallback estimates. For example, image estimates of 0.4, 1.8 and 0.3 seconds give a task estimate of 2.5 seconds.

The target is natural log of seconds per unit. Predicted seconds = units × exp(predicted log rate + worker correction). CatBoostRegressor uses RMSE, 120 iterations, depth 5, learning rate 0.06, random seed 42, two training threads, constant labels allowed, no verbose output or training files; prediction uses one thread. If all feature vectors are identical no tree can split, so the model is the mean log rate until a subsequent fit. Fitting runs in a manager thread; the event loop owns SQLite writes.

Each family needs **30 successful observations**. For photos, 30 timed images from one or more successfully published tasks suffice. Update workers to report per-image timings; the manager never divides a total duration by the number of files. Refit when `100 × current_count >= 133 × last_fit_count` (30 → 40 → 54). Persist the model and fitted count, rebuild worker corrections and recompute both waiting queues. Loading a saved model rebuilds calibration from history. A failed fit logs the error and retains the previous estimate. LLM rates are isolated by a fingerprint of API endpoint and model, or local backend and model path. Switching provider requests a new fit for that provider independent of growth, still subject to 30 matching samples. Changing only an API key does not change model identity.

## Calibration and runtime

For each non-LLM family, use Normal–Normal updating on worker log residuals. With prior offset N(0, 0.25) and unit observation variance, the posterior mean is `sum(log(seconds / units) − prediction) / (4 + n)`. A worker with no samples gets zero correction. A successful observation updates the worker calibration between global fits.

For **FFmpeg video encoding and audio extraction**, progress `p(t)` is output time divided by trimmed duration. The manager starts at `(0, 0)` and samples nondecreasing progress when active phase time advances. Stalls count toward the windows; pauses do not. Each rate uses linear interpolation at its window boundary and the available interval during startup.

```text
rate(W) = (p(t) − p(t − w)) / w, where w = min(W, t)
baseline = 0.13 × rate(13) + 0.87 × rate(130)
predicted_finish = t + (1 − p(t)) / baseline
α = 1 − exp(−Δt / 33)
finish = previous_finish + α × (predicted_finish − previous_finish)
remaining_seconds = max(0, finish − t)
```

The first positive baseline initializes the smoothed finish to the predicted finish. Later updates use the active time since the previous prediction as Δt. A zero baseline provides no new prediction. At 100% the phase has no time left. Audio extraction adds the predicted Whisper duration to its remaining time.

**Whisper** uses its progress percentage. For **photos**, the worker reports completed file count as a percentage and active time through that same file boundary. The manager divides the predicted seconds for completed images by the predicted task total, or uses the file count fraction if no estimate exists. Both phases smooth successive positive progress rates with fixed α = 0.30, starting with the first rate.

Until progress advances, use the modeled fraction remaining. Reset at phase/lease boundaries. Translation uses the global estimate minus elapsed time only.

At inventory discovery a worker with SVT encodes 60 synthetic 640×360 frames at preset 8 from FFmpeg lavfi `testsrc2=size=640x360:rate=30` to the null muxer (12-second limit). The manager derives B = 60 / elapsed seconds. Without a fitted model, video and photos use total frame pixels / (640 × 360 × B) × 1.35^(8 − preset), with cpu_used as the photo preset. Audio uses duration / (4 × B). These are rough cold-start heuristics. Missing benchmark, untrained Whisper/LLM and accelerator recognition start at zero; incompatible workers are excluded, never treated as fast.

## Non-preemptive online scheduling

[The scheduler](../manager/scheduler.py) first minimizes the predicted time until **all work finishes** (makespan). Only when queue finish times tie does it compare the earliest completed submission, then the next, and so on. A submission finishes at the latest finish of its running and waiting stages, not when its first stage ends. A future translation is not planned until it is queued. This is a bounded heuristic, not an optimality guarantee.

On each dispatch the manager replans only waiting work. Already leased work stays on its worker. [Queue.claim](../manager/queue.py) takes a ready job for the requesting worker from the same plan used by [waiting_views](../manager/app.py) for forecasts. A worker has a CPU clock and a clock for jobs requiring the whole worker, initialized from active remaining times. A running accelerator recognition blocks the latter but releases CPU. Audio extraction always starts on an idle worker. The only permitted overlap is one accelerated recognition and one video or photo job.

1. Exclude paused, offline, rechecking and incompatible workers and honor per-stage worker pins. Only translation waits for an outstanding producer of its SRT.
   A local LLM pause or daily busy window excludes only translation placements requiring a new model load. It does not change worker pins, the configured default, or other capabilities. A batch reservation alone is not evidence of a loaded model.
2. Plan media before starting a local LLM on that worker. Once the local batch starts, plan all ready translations for it before more media, including newly arrived work. A blocked SRT does not hold the worker. Virtual workers and the manager API can take ready translations independently. Every candidate respects explicit priority and manual order.
3. For a waiting video/recognition pair, compare the later of the two projected finish times across eligible placements, accounting for contention on a shared worker. The second placement remains provisional. Compare individual finish times, preferring free GPU/NPU recognition over CPU. Reject placements reaching or crossing the worker's alarm. Update provisional clocks as each job is placed. Unknown durations occupy their lane until actual progress or completion; zero never bypasses mutual exclusion.
4. Compare plans that start scarce or accelerated work first, keep short submissions together, or place long stages first for load balancing. Do not count a plan as faster for leaving more work unscheduled at an alarm. Keep the same reservations for media without a finish estimate as in the scarce-first plan. When all placements are timed, also try moving shorter submissions forward on their assigned workers, accepting the change only if it improves the same comparison.
5. Issue only placements that can start now, at most one per heartbeat or provider poll. The rest are provisional. If a task overruns the alarm, it keeps its lease. The device starts no new work and pauses when all running tasks finish or are canceled.

For example, if only one of two workers supports Whisper, it can start recognition for the first clip while the other encodes that clip. It can then recognize the next clips while the first encode runs. This is not a barrier: an encode can start sooner if that shortens the queue.
