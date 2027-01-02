# 01 · WebUI core, hooks and components

[Contents](00_app_overview.md) · [Routes](02_app_routes.md) · [Task editors](03_app_insert.md) · [HTTP API](04_manager_http.md)

The WebUI is a client-rendered React Router app. [routes.ts](../app/routes.ts) maps `/` and `/dashboard` to the same dashboard. The browser calls the manager through same-origin `/web` routes. The client does not communicate with workers or read the browser machine's media files.

## Root and presentation

| Source and symbol | Responsibility |
| --- | --- |
| [root.tsx](../app/root.tsx) · `links()`, `meta()` | Return font preconnect/stylesheet links and the document title respectively. |
| `Layout({children})` | Creates the HTML document, metadata, icon, initial color scheme, scroll restoration and scripts. |
| `App()` | Wraps the route outlet in Strict Mode, a shared QueryClient, MUI theme, snackbar provider and CSS baseline. |
| `ErrorBoundary({error})` | Provides a specific 404 view, handles other route responses and shows exception details and stack in development. |
| [theme.tsx](../app/theme.tsx) · `theme` | Configures Inter typography, class-based light/dark color schemes and selected navigation styling. [app.css](../app/app.css) supplies global styles. |
| [appbar.tsx](../app/components/appbar.tsx) · `AppBarComponent()` | Links the WebUI version tag to the GitHub releases list. Watches manager health and controls notifications, the disconnection overlay and the theme. |
| `changeThemeMode()` | Switches the saved scheme in relation to OS preference. |
| [disconnect_backdrop.tsx](../app/components/disconnect_backdrop.tsx) · `DisconnectBackdrop({open})` | Covers the interface on health failure; polling continues and restores the current screen after recovery. |
| [action_dialog.tsx](../app/components/action_dialog.tsx) · `ActionDialog(props)` | Wraps MUI Dialog. Plain Enter clicks an enabled `button[data-dialog-confirm]` in the current dialog only. Respects prevented events, composition, modifiers, repeat, interactive controls and nested surfaces. MUI handles Escape. `ConfirmButton` is shared by device actions, task cancellation, output-name resets and history clearing. |

## Network, storage and health

[api.tsx](../app/hooks/api.tsx) exports `api`, a ky client with JSON content type, no automatic retries and a 38-second default timeout. Some editor requests override the timeout. The client adds `/web` to all manager requests.

| Module and symbol | Contract |
| --- | --- |
| [storage.tsx](../app/hooks/storage.tsx) · `useLocalStorage<T>(key, defaultValue)` | Returns `[state, setState]`. Reads a JSON preference from local storage and saves changes. |
| [health.ts](../app/hooks/health.ts) · `FunctionHealth`, `HealthResponse` | FunctionHealth maps capabilities to null or a blocking message. HealthResponse includes manager status, the default translation worker ID and configured LLM workers. |
| `useHealthQuery(poll=true)` | Queries `/web/health` under `["health"]`. Optional three-second polling, no retries or focus refetch. |
| `useFunctionHealth()` | Reads health without starting another polling loop. Provides blocking messages during loading/errors and marks translation as checking during settings saves. The sidebar and editors use configured capabilities, not live availability. Photo needs an encoder, Video needs an encoder or Whisper, and Translate needs an LLM worker. |
| [fleet.ts](../app/hooks/fleet.ts) · `Rule`, `Device` | Rule describes a single path replacement. Device combines configuration, capabilities, presence, telemetry, pause and credential status. |
| `VirtualDevice`, `FleetDevice`, `deviceName(device)` | A virtual device exposes its alias, provider URL, model and pause state. FleetDevice covers both device kinds. Physical workers without an alias use the inventory name. |
| `useFleet<T>(path)` | Polls `dashboard` every 833 ms and `devices` every three seconds with query key `[path]` and a cancellation signal. |
| `useFleetAction()` | Returns a mutation taking `{path, method?, json?}` (POST by default, also PUT/DELETE). Invalidates devices, dashboard and health on success; reports errors through `pushError`. |
| [fleet.tsx](../app/components/fleet.tsx) · `PauseButton({device})` | Hover for both pause modes or click to pause immediately. Virtual devices and active local LLM jobs only allow draining. Play resumes a paused worker after initial setup. |
| `gib(bytes)`, `Load({device})` | Formats GiB to one decimal; Load renders CPU and memory bars using current usage and total inventory memory. |
| [history.ts](../app/hooks/history.ts) · `useHistory(state)` and [HistoryList](../app/components/history_list.tsx) | Reads completed or failed rows by query key. Clearing requires confirmation and refreshes the matching list after success. |

## Notifications and reusable layout

[error_popout.tsx](../app/components/error_popout.tsx) centralizes notistack notifications. `pushMsg(text, level)` sends a dismissible, deduplicated six-second message when `openMsg` is enabled. `pushError(error, prefix="")` converts HTTP status and string detail, timeout, network and other errors into an error message. `setOpenMsg(open)` changes the gate and clears stale messages when re-enabling.

| Source and component | Role |
| --- | --- |
| [frame.tsx](../app/components/frame.tsx) · `NobarOverflow` | Vertically scrollable flex column with hidden scrollbars. |
| `ColumnWidth` | Fixed-width or flexible column for side-by-side editors. |
| [icon_menu.tsx](../app/components/icon_menu.tsx) · `IconMenu` | Shared keyboard, hover and click handling for worker controls, Add device and task filters. A primary action can open a secondary menu; multi-select keeps the filter menu open. |
| [task_list.tsx](../app/components/task_list.tsx) · `TaskList`, `TaskRow`, `TaskDialog` | Shared title, scrollable task rows and [task dialog layout](../app/components/task_dialog.css). The dialog groups status, timing, retries, and any errors above the file details. |
| [frame.tsx](../app/components/frame.tsx) · `TaskGrid` | Responsive input, output and optional encoding columns for [TaskDetails](../app/components/task_details.tsx). |
| `GridColumn` | Input and Output islands share a row on wide screens. Encoding spans the full row. |
| [no_content.tsx](../app/components/no_content.tsx) · `NoContent` | Renders an empty task-list message using the supplied title. |

## Path and option selectors

[path_dialog.tsx](../app/components/path_dialog.tsx) shares one picker across task inputs, output directories, worker models and prefix rules. `PathField` allows manual input for models and prefixes. Prefix pickers browse manager or worker folders only, insert a trailing slash and do not change the saved task or model directories.

- `PathDialog` displays every level from `/` in MUI Breadcrumbs. The small back arrow goes up one level. Opening, navigating, refreshing and retrying fetch a fresh listing from [the selected device](04_manager_http.md#filesystem-and-probing), without a query or HTTP cache.
- Only output and prefix pickers let you confirm the folder shown in the breadcrumbs while its contents load. Task input and model pickers wait for the listing.
- Choosing a file remembers its parent; choosing a folder remembers that folder. Navigating or canceling does not change the saved location. Only output pickers create directories; creation opens the new folder without selecting it.
- `useOutputDirectory` uses the task destination for edits and retries. New tasks load the manager's saved output folder, with a separate choice for merged video. With no saved destination, select a folder before submitting.

[WorkerSelector](../app/components/worker_selector.tsx) shows eligible workers and their availability. Media stages allow automatic selection; translation uses a configured worker and shows its provider and model.

[select.tsx](../app/components/select.tsx) supplies the shared selection rules:

- `RotateSelector` maps orientation labels to numeric indices, null to None, and an empty selection to Mixed.
- `LanguageSelector` in source mode offers source languages excluding the two regional Chinese variants.
- `isValidDestination(originals, destination)` rejects generic `zh` as a target, any identical source language and regional Chinese targets for generic Chinese input.
- In destination mode, `LanguageSelector` filters against all source languages and shows a now-invalid choice as disabled. Both modes support clearing an existing value without choosing a new one.

## Task details and client types

[task_info.tsx](../app/components/task_info.tsx) renders the metadata used in editors and task dialogs.

| Symbol | Responsibility |
| --- | --- |
| `formatBytes(bytes)` | Formats powers of 1024 with up to two decimal places using B through TB labels. |
| `FileIndex`, `CountTitle` | Render three-digit file positions and section titles with tabular counts. |
| `TaskFields`, `TaskPath` | Show labeled values and full file paths with the filename emphasized. |
| `MediaFiles`, `MediaInfo` | Show video and photo metadata. Batches have numbered, expandable files. Completed photos include size reduction relative to the corresponding input. |
| `VideoArgsComponent` | Shows requested encoding, trim and subtitle options. |
| `ImageArgsComponent` | Shows photo quality and preset. |

Use the [manager models](05_manager_models.md) for wire validation. TypeScript interfaces describe the data each screen consumes, not runtime validators.

| Client model module | Exports and usage |
| --- | --- |
| [const.tsx](../app/models/const.tsx) | `UI_VERSION` identifies this client. `Language` maps codes to labels, `LanguageKey` is its key union and `Rotate` is the ordered transform label list. |
| [task.tsx](../app/models/task.tsx) | `VideoInfo` and `ImageInfo` describe editor inputs; client ImageInfo includes task-only fields. `VideoTranscodeArgs`, `ImageTranscodeArgs` and `LLMTranslateArgs` describe options. `VideoTaskInfo`, `ImageTaskInfo` and `LLMTaskInfo` form submission bodies. |
| [settings.tsx](../app/models/settings.tsx) | `SystemSettings` holds the manager log level, fleet certificate limit and display prefix rules. `TranscodeSettings` includes task and encoder options. `TranslatorSettings` combines `WhisperSettings` and `LLMSettings`. `ApiPath` holds directory and file name lists. |
| [waiting.tsx](../app/models/waiting.tsx) | `WaitingBase` adds UID, stage estimate, forecast worker and finish time, display paths, retries and errors. `ApiWaiting` combines those fields with the video, photo or translation submission. `TaskGroup` adds any related stages in the same state. |
| [failed.tsx](../app/models/failed.tsx) | `ApiFailed` adds UID, errors and time to the video, photo or translation submission. Failed translations have `type: "llm"`, SRT paths, languages and an optional worker ID. |
| [duration.ts](../app/models/duration.ts) | `duration` formats seconds on the dashboard. `eta` also handles unknown estimates (a dash) on the dashboard and in task dialogs. |
| [completed.tsx](../app/models/completed.tsx) | `ApiCompleted` discriminates `VideoCompleted`, `ImageCompleted`, `WhisperCompleted` and `LLMCompleted` by `type`. Their output shapes differ; see [history](04_manager_http.md#monitoring-queue-operations-and-history). |
