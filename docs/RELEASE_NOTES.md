## Changes since v5.0.0-rc2

- **Breaking: RC3 requires a fresh manager volume.** Schema v8 does not import or patch older queues. Finish outstanding work, export device settings, record global settings and back up the stopped volumes. Re-pair workers and restore settings. AIO also needs a fresh worker identity volume.
- **Upgrade the manager, workers and local inference plugins together.** Translation now matches numbered cues even when replies arrive out of order. System → Retry controls retries for individual missing cues. Unresolved cues are omitted; if none translate, the task fails.
- Waiting, Completed and Failed now group related stages by submission. Open a row to inspect each stage, edit waiting stages or retry a failed stage without losing its group.
- Both queues show estimated finish times and flag partial forecasts. Scheduling now compares plans for the whole queue. Turn off **System → Scroll to top** to keep your place when moving a task to the front.
- View live translation prompts and replies on the dashboard. Set a one-time pause or daily busy hours to prevent new local model loads without interrupting a loaded model. Canceling local inference stops its child process.
- Photo batches hide AVIF inputs by default. Use **Show AVIF** to include them. Translation tasks now have their own overwrite control.
