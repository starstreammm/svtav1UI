# 03 · Task editors and input helpers

[Contents](00_app_overview.md) · [Routes](02_app_routes.md) · [Submission API](04_manager_http.md#submission-and-editing) · [Payloads](05_manager_models.md)

Under **Add task**, **Video** supports both encoding and subtitle recognition. A new task starts with defaults. A standalone retry seeds a new submission from `retry_task`; a linked retry sends the failed stage’s UID as `retry_uid` and leaves completed stages alone. A waiting edit sends the `edit_task` UID as `update`. `onClose` signals successful submission to the parent, while `onCancel` dismisses without that success action.

| Editor | Submission unit | Destination |
| --- | --- | --- |
| Video, separate outputs | One request per clip | Per-clip filename under the selected directory. |
| Video, multi-in-one | One ordered array of compatible clips | One output based on the first clip's name. |
| Subtitle-only generation | Video payload with type `whisper` or `whisper_llm` | Beside each input, replacing its extension with `.<subtitle>.srt`. A merged job uses the first input. |
| Photos | One request for the batch | Directory plus each image's `output_name` and `.avif`. |
| Translation | One request per SRT | Derived target-language path or edited destination. |

## Shared input flow

[EditorDialog, EditorContent and EditorSettings](../app/insert/editor_layout.tsx) lay out the task editors. Video uses three columns. Photos place outputs above settings beside the input list. Translation uses input and settings columns. The islands stack on narrow screens. Photo and translation editors share the scrollable Settings island. [TaskEditor](../app/insert/task_editor.tsx) opens the matching editor for a waiting edit or failed retry.

[EditorActions](../app/insert/editor_actions.tsx) renders Cancel and either Insert, Save or Retry, availability messages and the busy indicator. The same cancel handler controls the button and Escape. Video blocks dismissal during submission; photos and translation block it while saving an edit, and translation also blocks it during a linked retry. For new media tasks, `TaskSettingsStatus` shows loading or failure until [manager settings](02_app_routes.md#settings-helpers) are available.

[models.tsx](../app/insert/models.tsx) defines the editor-only data:

- `VideoResponse` pairs probed `info` and suggested `args`. `VideoInsertConfig` holds priority, AV1 visibility, combining, subtitle-only mode, orientation and language defaults.
- `LLMResponse` pairs an SRT path with its source language.

[file_paths.ts](../app/insert/file_paths.ts) defines `InputFile` as a video response, photo metadata or subtitle tuple. `inputPath(file)` extracts the path. `appendUniqueFiles(current, incoming)` preserves order and drops duplicates both against existing files and within the incoming set, returning the original array if unchanged. `findDuplicatePath(files)` returns the first repeated path or undefined. Comparisons use exact strings; the manager separately resolves filesystem paths.

### File selector

[file_selector.tsx](../app/insert/file_selector.tsx) uses `FileSelectorProps` and `FileSelectorItemProps` to distinguish video, image and subtitle data and callbacks.

| Component or handler | Responsibility |
| --- | --- |
| `FileSelector` | Owns the expanded path, duplicate warning, sortable list and add controls. Locked video and translation edits prevent input changes. |
| `FileSelectorTitle` | Shows the visible count, clear action and **+ Add** button for unlocked inputs. Photos offer **Show AVIF**. Video offers **Show AV1** and **Merge**, disabled for locked or subtitle-only input. |
| `FileSelectorItem` | Drag an unlocked row to reorder it. Click a photo or video row to toggle metadata. Reordering maps visible positions back to the full input list. |
| `FileSelectorAddNew` | Opens the [path dialog](../app/components/path_dialog.tsx) at the manager’s last input directory. Handles progress and cancellation. |
| `handleInsert(path, files?)` | Passes a single file as `[path]`. **Add all files** expands the visible names for subtitles or 1–29 media files and passes the folder for larger media batches. Disabled when there are no matching files. |

[media.ts](../app/insert/media.ts) handles both video and photo requests.

- `probeInputs(type, paths, signal)` sends directory strings to `/web/task/spawn/batch`. For a list of paths it requests `/web/task/spawn` once per distinct path, reports individual errors and returns successful results in order. Video probes return `VideoResponse` objects and photo probes return `ImageInfo` objects. Directory and single-photo probes allow 18 minutes. Single-video probes use the API client default.
- `submitTask(task, priority, update?, signal?, retry_uid?)` posts to `/web/task/submit` with the optional edit UID. The timeout is one minute for video or Whisper and three minutes for a photo batch. The photo editor supplies an abort signal.

## Video and Whisper

[video/index.tsx](../app/insert/video/index.tsx) · `VideoInsertTaskDialog` manages files, settings, output refs, per-file or merged arguments and availability. It reuses initial arguments when the original clip sequence is unchanged. Otherwise combining calls the multi-input endpoint; a failed compatibility check turns combining off. The top-level type, not bitrate, selects the pipeline. `videoType` chooses video, whisper_video, whisper_video_llm, whisper or whisper_llm using the selected languages and subtitle-only switch. Photos submit type photo.

- **Transcode worker** (also in Photos) and **Whisper worker** default to **Automatic**. A choice pins only that stage. **LLM worker** preselects the default as in Translate. Per-file language overrides determine which pins apply. Combined submissions appear as one task with separately editable recognition and video stages.
- **Show AV1** controls which clips participate in validation, merge compatibility, output naming and submission. Hidden clips stay in the editor until cleared or closed.
- **Generate Subtitles Only** disables folder selection and renaming, hides AV1 warnings and uses the input path as the manager’s naming base. For example, English recognition of `film.part1.mkv` produces `film.part1.en.srt`. Edits and retries of a linked subtitle stage instead keep the combined task’s saved output base. Switching back restores the video output controls.
- `onCommit()` reads output paths from the active output component. A waiting edit or merged job sends a single payload. After a partial batch failure, the editor keeps failed and hidden clips and removes successful submissions.
- Nested `onEnd()` clears busy state, navigates new submissions to the dashboard or retries to failures, and calls the parent success handler. Edits stay on the waiting page.

[video/function.tsx](../app/insert/video/function.tsx) provides these helpers. Request failures are reported and rethrown.

| Function | Behavior |
| --- | --- |
| `videoTaskLock(health, args, onlySubtitle)` | Returns the blocking reason or null. Checks for disabled encoding without a subtitle language, then required video, Whisper, probe and translation capabilities. Failed-task retry also uses this check. |
| `fetchMultiTaskInfo(files)` | Sends `VideoInfo[]` to `/web/task/spwan/multi` and returns compatible shared arguments. |

### Output controls

[video/output.tsx](../app/insert/video/output.tsx) exposes output values to the parent through React refs.

| Symbol | Responsibility |
| --- | --- |
| `SingleOutput` | Renders a separate output for each visible input, supports batch rename/reset, and exposes a getter returning input path → destination. AV1 rows are hidden unless allowed. |
| `MultiOutput` | Uses one output item, shared arguments and summed duration. Its getter returns `{path}` or throws if the item is not ready. |
| [`OutputTitle`](../app/insert/output_title.tsx) | Renders the output header and [folder picker](01_app_core.md#path-and-option-selectors) shared by video and photos. |
| `OutputItem` | Shows a numbered output stem and the retained time range (`Full` if untrimmed). Click the stem to edit it; blur or Enter saves and Escape cancels. Submission combines the directory and stem with the existing extension or MP4 by default. |
| `OutputItemRef` | `name` and `setName(stem)` expose the editable stem; `reset()` restores the input stem and `get()` returns the full destination. |
| [SettingItemFrame](../app/components/settings/frame.tsx) | Uses the compact layout to group each option label, description and control. |
| `OutputEditDialog` | Drafts rotation, languages and trims. **Advanced** expands the bitrate and filter fields. Requires nonnegative integer trims leaving positive duration, nonnegative integer rates and nonblank pixel format and zscale. Returns updated args or null. |

[video/settings.tsx](../app/insert/video/settings.tsx) · `SettingsPanel` scrolls independently of the inputs and outputs. **Settings** groups priority, output policy, rotation and retries. **Subtitles** expands when enabled. Selecting an original language reveals the Whisper worker and translation language; selecting a translation language reveals the LLM worker. **Transcode** starts collapsed and retains the worker and [encoder settings](../app/components/settings/transcode.tsx) when closed. Subtitle-only mode hides deletion, rotation, retry and the Transcode island.

The reset buttons restore only their own island's defaults, without saving to the manager. The parent-supplied `updateArgs` applies changes to merged arguments or to each clip. Changing or resetting the default rotation updates clips that still match the old default and preserves other rotations.

## Photos

**Show AVIF** is off for new batches and starts on when an edit or retry contains AVIF inputs. Hidden photos stay in the editor until cleared or closed. Only visible photos count toward validation, renaming, rotation and submission.

| Source and symbol | Responsibility |
| --- | --- |
| [image/index.tsx](../app/insert/image/index.tsx) · `ImageInsertTaskDialog` | Manages input photos, output directory, priority, batch encoding options, rename/reset and rotation dialogs. Uses existing task args when supplied or defaults from transcode settings. |
| `onCommit()` | Blocks while adding files or when health, emptiness or duplicates prevent submission. Posts one batch with the optional edit UID and notifies the parent on success. |
| `RenameActions` | Applies the preview to the batch in one state update. Only `output_name` changes. |
| [image/rotate.tsx](../app/insert/image/rotate.tsx) · `RotateImageDialog` | Drafts rotation and selection per photo, shows mixed values for differing selections, supports group or individual changes and writes rotations back on confirmation. |

## Subtitle translation

[llm/index.tsx](../app/insert/llm/index.tsx) · `InsertLLMTaskDialog` maintains path/language tuples, a common target language and the optional edit destination. The target must be valid for every original. The LLM worker selector applies to the batch. New tasks preselect the manager’s default worker. Edits and retries preserve the original worker ID; if it is no longer configured, select a replacement. Offline and paused workers remain selectable. Each submitted task includes the chosen ID. Embedded LLM settings affect the manager's shared configuration, not just this job.

**Overwrite** applies to this batch only. It starts from the system default for new translations and preserves the saved choice on edits and retries.

`onCommit()` submits each file independently. An edit uses its explicit output; a retry keeps the previous path if input and target language match. New work derives the path. Failed submissions stay in the dialog for correction.

[llm/function.tsx](../app/insert/llm/function.tsx) exports:

- `getOriginalLanguage(path)`: reads a recognized code immediately before lowercase `.srt`, falling back to English.
- `getOutputPath(path, destinationLanguage)`: removes the extension and, if present, the preceding dotted segment before appending the target suffix. For example, `film.en.srt` becomes `film.ja.srt`. It does not check whether the removed segment is a language code.
- `submitTask(task, update?, retry_uid?)`: posts one SRT job to `/web/task/submit/llm`, passing the stage UID for an edit or linked retry.

## Batch renaming

[rename.tsx](../app/insert/rename.tsx) edits **output stems**, not existing files. Photos and separate video outputs use `RenameActions`. Reset requires confirmation and restores `defaultStem(path)`, the input filename without its final extension.

`BatchRenameDialog` takes the current stems when opened. It derives the preview from the selected rows and the active tool, then commits that same list on **Rename**. Unselected rows keep their names and do not advance the counter. An empty transformation keeps the original stem.

| Tool | Behavior |
| --- | --- |
| Replace Text | Replaces matching text, with an optional positive replacement limit. |
| Regex Replace | Uses a global JavaScript regular expression, not Python path-rule syntax. Invalid expressions show an inline error and disable Rename. |
| Add Text | Prepends or appends text to each selected name. |
| Format | Combines a custom or original stem with an index or zero-padded counter before or after it. The start value must be finite and nonempty. Counter width follows the start string. |
