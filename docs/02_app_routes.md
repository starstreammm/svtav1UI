# 02 · WebUI routes and page actions

[Contents](00_app_overview.md) · [Shared components](01_app_core.md) · [Task editors](03_app_insert.md) · [HTTP API](04_manager_http.md)

These are browser routes from [routes.ts](../app/routes.ts), **not** manager endpoints. The dashboard polls every 833 ms to match the worker heartbeat. The device page polls every three seconds. Only the open Waiting or Translations page subscribes to queue events. History refreshes every five seconds and after changes.

## Navigation

| Browser path | Source and behavior |
| --- | --- |
| Shared layout | [frame.tsx](../app/routes/frame.tsx) · `Home()` renders the app bar, responsive navigation, outlet and three health-gated Add task actions. `groups` defines navigation labels and paths. Local `close()` clears the active insert dialog. |
| `/`, `/dashboard` | [dashboard.tsx](../app/routes/dashboard.tsx) · `Dashboard()` polls running work and online physical and virtual devices. Separate counts link to the media queue, translation queue, completed history and failed history. Resolves device IDs to aliases or hardware names and exposes per-device pause and utilization. |
| `/devices` | [devices.tsx](../app/routes/devices.tsx) · `Devices()` lists paired devices, manages invitations and editing, and offers confirmation, instant/drain pause, resume, confirmed shutdown for online workers, virtual device offline control, a scheduled pause and revocation. Polls the device list every three seconds. The pairing dialog separately checks enrollment every second. |

### Dashboard and devices

- Each [running row](../app/models/running.ts) opens the queue’s `TaskDialog` and fetches its original inputs and settings on demand. The separate arrow button opens live progress, phase-specific metrics and confirmed cancellation. For translations, [Live dialogue](../app/components/live_dialogue.tsx) beside **Cancel task** shows the prompt and model output. It polls only while open and follows new output unless you scroll up.
- The **Add device** [IconMenu](../app/components/icon_menu.tsx) starts pairing on primary click. Hover, press Down Arrow or use the touch menu for **Pair a device** and **Add virtual device**. Opening the menu alone creates no invitation.
- `PairingDialog` receives an `Invitation` containing the future device ID and one-time code. `validAddress(host)` checks the hostname or IP before the dialog appends `@address` for both copy buttons. Each waiting status check extends the deadline by 13 seconds. Enrollment immediately opens the new worker’s settings and refreshes the list. Canceling revokes the invitation.
- [`VirtualDeviceDialog`](../app/components/virtual_device_dialog.tsx) creates or edits a manager-side API provider. The dialog sends the alias, base URL, model ID and API key. A blank key keeps the saved secret only if the URL stays the same.
- [DeviceInfoDialog and Abilities](../app/components/device_info_dialog.tsx) show hardware, software, raw tool output and capability badges. `Abilities` renders SVT-AV1, Whisper CPU/GPU/NPU and local backend badges from inventory, not the optional file-presence check. Whisper needs an ASR model and a local backend must be selected with a model path for its badge to use the primary color.
- `Editor({device, onClose})` maintains a draft of one device's configuration. Click the name in the title to edit it. Blur saves only the name, defaulting to the hostname. `change(patch)` merges a configuration patch; [PrefixRules](../app/components/prefix_rules.tsx) edits and reorders mappings. Both paths accept typing or folder selection. Save requires nonempty find patterns and [mapping verification](07_fleet_protocol.md#mapping-checks) for new or changed rules. Errors leave the draft open. The first full configuration save enables dispatch; later edits preserve the pause state. [Import and Export](../app/components/device_settings_files.tsx) read and download JSON drafts locally for either device type. Import requires matching settings and does not save. Certificates, status and API keys are excluded.
- **Installed tools** checks automatically once per setup dialog when the worker is online. After setup, **Device settings** shows a **Check** button instead. The last report controls the **Whisper models** and **Local inference** sections independently, including the list of installed backends. [PathField](../app/components/path_dialog.tsx) browses BIN/GGUF files on the selected worker. Local inference also accepts a model directory. The last selected folder is remembered per worker. Neither check saves the draft. The latest result is also under **Info** alongside the separate capability inventory.
- `DeviceActions` handles settings, information, availability and deletion. **More → Offline** offers **After current work** or **Immediately**. The latter cleans temporary files and requeues unfinished jobs without spending a retry. **Cancel** has keyboard focus. Only virtual devices offer **Bring online**. [WorkerAvailability](../app/components/worker_availability.tsx) converts a local date and time into a Unix deadline for the pause alarm. [IconMenu](../app/components/icon_menu.tsx) provides the menu interactions.
- On local LLM devices, **Pause → Pause LLM task until…** sets, edits or clears a one-time restriction. **Settings → LLM busy time** saves a daily window with the browser’s time zone. During that window, **Resume LLM task** skips the current occurrence and clears any overlapping one-time pause. The pause dialog then offers **Use saved busy time** to restore that occurrence. Neither restriction stops a loaded model or pauses media. Settings exports include the daily window but not temporary overrides.

## Waiting queues

Waiting, Completed and Failed group stages by submission within each state. A group with only Translate left to wait appears in Translations instead of Waiting, even while it awaits subtitles. Once complete, the translation rejoins completed stages with the same group ID. Open a row to switch between stage details. Running stages stay separate.

In both queues the [forecast clock](../app/hooks/task_time.tsx) anchors each row and its dialog to when that row’s forecast arrived. The title compares absolute finish times across rows. Times include seconds and use the browser’s 12/24-hour preference. The title and dialog show the date (for example, `Jan 2, 2027`); rows show a calendar-day offset only for later dates. The third line sums estimated execution time across waiting stages, excluding queue time. Pending translations show only **Awaiting subtitles** in place of the ETA.

When only some parts of a waiting task have estimates, **Not earlier than** shows the earliest local time the whole task could finish. It uses the latest known stage finish or lower bound, so parallel stages are not added together. For unassigned stages with a known processing duration, it assumes an immediate start. A fully estimated row shows the latest projected finish instead. In Completed, the time above the arrow adds up only the stages already completed, even when they ran in parallel.

Waiting, Completed and Failed share a filter menu. Hover or click the filter icon to select any combination of Video, Photo, Subtitle and Translate. A row matches any selected tag, including linked subtitles on completed videos. **All tasks** clears the selection. Photo rows show the common input directory and file count.

| Source | Functions and behavior |
| --- | --- |
| [waiting/index.tsx](../app/routes/waiting/index.tsx) · `/waiting` | `WaitingQueue` owns both lists. Both titles show the count and latest local finish across the full queue, independent of filters. A partial estimate excludes unknown finishes. A dash means no estimate is available. Visible positions start at `No.001` in each queue; actions still use UIDs. Click a row for details, drag to reorder, or use move-to-top, edit and delete. The projected finish includes queueing. |
| `move(task, index)` | Keep positions fixed during a drag, resolve them against the unfiltered list and send neighboring UIDs. The stream delivers the new order. Move to top targets the whole queue. |
| [waiting/llm_index.tsx](../app/routes/waiting/llm_index.tsx) · `/llm-waiting` | Renders the same queue with source and target languages. |
| [task_details.tsx](../app/components/task_details.tsx) | `TaskDetails` shows source files, destinations, output policy and task-specific settings. Running and failed rows reuse these islands. |

[waiting/function.tsx](../app/routes/waiting/function.tsx) provides the list operations:

| Symbol | Behavior |
| --- | --- |
| `ApiSort` | Group IDs for Waiting, stage IDs for Translations. Send the moved ID and optional preceding/following IDs (`last`, `next`). Omit a missing neighbor at a list edge. |
| `useWaitingList(translations)` | Opens one HTTP event stream for the mounted queue and closes it on exit. Each connection starts with that queue’s snapshot, then patches only changed groups and forecasts. |
| `resortWaitingItem(sort)` | Posts neighbor IDs to the shared sort endpoint. |
| `deleteWaitingItem(task)` | Deletes the row’s queued stages by UID. A translation awaiting publication has no separate action yet. |

## Completed and failed history

Both pages use [HistoryList](../app/components/history_list.tsx) and [useHistory](../app/hooks/history.ts). The query key is the manager-relative path. Clearing requires confirmation, posts to the matching clear endpoint and refreshes that list on success. The manager retains published files and ETA observations.

- [Completed](../app/routes/completed/index.tsx) at `/completed` uses group IDs. Deleting a row removes its displayed completed stages only. Published subtitles appear as separate stages in the group. [Details](../app/components/task_details.tsx) compare input/output photos, show video metadata and arguments, or display SRT paths and languages.
- [Failed](../app/routes/failed/index.tsx) at `/failed` computes retry availability. The shared list handles deletion by UID. [FailedItem](../app/routes/failed/item.tsx) shares the [stage action](../app/components/stage_action.tsx) and [task editor](../app/insert/task_editor.tsx) with Waiting. [ErrorDetailsDialog](../app/routes/failed/dialog.tsx) lists the errors for each attempt.

**Retry:** for one failed stage, click Retry to review its saved settings in the insert dialog. For several failed stages, hover over Retry or press Down Arrow to choose one. Click the button itself to review all available stages in tabs and submit them with **Retry**.

Each successful retry creates a separate new task and removes only its own failure. Cancel or Escape leaves the list unchanged. Unavailable stages and rejected submissions stay in Failed. Completed stages are untouched. In `--test` mode, **Recital** and **Festival** each have a failed video and subtitle stage.

## Settings pages

Three manager objects back four screens. A page reset merges just its group of defaults into the current settings before saving. See [server settings and ranges](05_manager_models.md#settings).

| Browser path and source | Components and actions |
| --- | --- |
| [sys_settings.tsx](../app/routes/settings/sys_settings.tsx) · `/sys_settings` | `SystemSettingPage()` shows the manager log level, the fleet-wide certificate inactivity limit, task-list prefix hiding, overwrite, deletion and retry options. **Scroll to top** is a browser preference shared by both waiting lists. It follows tasks moved into first place. The `recheck` mutation requests new inventory and invalidates health. |
| [tran_settings.tsx](../app/routes/settings/tran_settings.tsx) · `/tran_settings` | `TranscodeSettingPage()` groups rate control, preset, key interval, lookahead and scene detection under Video, and CRF and photo preset under Photo. |
| [whisper_settings.tsx](../app/routes/settings/whisper_settings.tsx) · `/whisper_settings` | `WhisperSettingPage()` edits recognition and VAD fields in shared translator settings and shows Whisper availability. Device-specific model paths belong on the Device page. |
| [llm_settings.tsx](../app/routes/settings/llm_settings.tsx) · `/llm_settings` | The Translation page and translation dialog share [TranslationFields](../app/components/settings/translation.tsx) for generation limits, temperature and a JSON array prompt. Only the standalone page edits the prompt and sets the default worker. The first prompt edit on each visit or reload triggers a warning before saving. Cancel discards that edit. [WorkerSelector](../app/components/worker_selector.tsx) lists the same configured workers here and in the insert dialog. |
| `OpenAIConnectionFields({value, onSave})` | For an existing Manager API worker, splits the provider string into URL, key and model drafts and saves the joined value when focus leaves the field group and the value changed. |

### Settings helpers

[settings.ts](../app/hooks/settings.ts) wraps manager settings calls and reports request errors.

- `useSettings("system")` serves the manager log level, certificate limit and display prefixes; `useSettings("transcode")` serves System and Transcoder; `useSettings("translator")` serves Whisper and Translation. The hook returns `{config, update, isError}`. It serializes full-object saves per group, shows pending values, caches the server response and refreshes health after translator writes.
- `useTaskSettings(initial?)` reads the manager’s transcode defaults for new tasks or starts from the saved settings for an edit or retry. Changes stay in the editor. Video **Reset** refetches the manager defaults without writing them.
- [default.tsx](../app/routes/settings/default.tsx) holds reset values. System resets fleet and task defaults, including enabling source deletion. Transcoder resets encoding options. Whisper resets recognition and VAD parameters while model paths stay on each device. Translation resets the prompt and generation settings and returns to automatic worker selection. Manager API credentials and virtual devices remain configured.
- [settings/frame.tsx](../app/components/settings/frame.tsx) provides `SettingItemFrame` for a horizontal, stacked or compact control with a description tooltip, `SettingSwitch` for boolean options, `SettingsStatus` for loading and error messages, `FunctionStatus` for Whisper and translation availability, `SettingTitleFrame` for the shared heading and optional actions, and `SettingSection` for content islands.
- [settings/slider.tsx](../app/components/settings/slider.tsx) provides `SettingSlider`. Each slider is paired with an editable numeric field. Typed values are clamped and rounded to a step relative to the minimum.
- [settings/transcode.tsx](../app/components/settings/transcode.tsx) shares overwrite, source deletion and retry controls between System and media editors. `VideoSettings` and `PhotoSettings` also serve the Transcoder page. The video editor places `BitrateSetting` above its advanced section and exposes `minsection_pct` there. The page and editors supply different change handlers: only settings pages write manager defaults.
