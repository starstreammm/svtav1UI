import { EditorDialog, EditorContent } from "../editor_layout";
import EditorActions, { TaskSettingsStatus } from "../editor_actions";

import { useRef, useState, useEffect, useMemo } from "react";
import { useNavigate } from "react-router";

import type { VideoTaskInfo, VideoTranscodeArgs } from "~/models/task";
import { mediaWorkerLock, useFunctionHealth, useHealthQuery } from "~/hooks/health";
import type { EditorProps, VideoResponse, VideoInsertConfig } from "../models";
import { pushError, pushMsg } from "~/components/error_popout";
import { useOutputDirectory } from "~/components/path_dialog";
import { isValidDestination, RotateSelector } from "~/components/select";
import { SettingItemFrame } from "~/components/settings/frame";
import { useTaskSettings } from "~/hooks/settings";
import { fetchMultiTaskInfo, videoTaskLock, videoType } from "./function";
import { probeInputs, submitTask } from "../media";
import FileSelector from "../file_selector";
import { appendUniqueFiles, findDuplicatePath } from "../file_paths";
import OutputIsland from "../output_title";
import { RenameActions } from "../rename";
import RotateSetting from "../rotate";
import { OutputItem, type OutputItemRef } from "./output";
import SettingsPart from "./settings";

export default function VideoInsertTaskDialog({
    retry_task,
    edit_task,
    startWithSubtitlesOnly = false,
    onClose,
    onCancel,
}: EditorProps<VideoTaskInfo> & { startWithSubtitlesOnly?: boolean }) {
    const navigate = useNavigate();
    const health = useFunctionHealth();
    const { data } = useHealthQuery(false);
    const initialTask = edit_task ?? retry_task;
    const subtitlesOnly = initialTask ? !initialTask.type.includes("video") : startWithSubtitlesOnly;

    const { settings, setSettings, isError, refetchDefaults } = useTaskSettings(initialTask?.settings);
    const [config, setConfig] = useState<VideoInsertConfig>(() => ({
        priority: false,
        transcode_worker_id: initialTask?.transcode_worker_id ?? null,
        whisper_worker_id: initialTask?.whisper_worker_id ?? null,
        llm_worker_id: initialTask?.llm_worker_id ?? null,
        multi_in_one: (initialTask?.input.length ?? 0) > 1,
        only_subtitle: subtitlesOnly,
        allow_av1: subtitlesOnly || initialTask?.input.some((file) => file.codec === "av1") === true,
        subtitle: initialTask?.args.subtitle ?? (subtitlesOnly ? null : undefined),
        tran: initialTask?.args.tran ?? null,
        tran_inmediate: initialTask?.args.tran_inmediate ?? false,
    }));
    const directory = useOutputDirectory(
        config.multi_in_one ? "multi-output" : "output",
        initialTask?.output.slice(0, initialTask.output.lastIndexOf("/") + 1),
    );
    const [allFiles, setFiles] = useState<VideoResponse[]>(
        () => initialTask?.input.map((info) => ({ info, args: initialTask.args })) ?? [],
    );
    const files = useMemo(
        () => (config.allow_av1 ? allFiles : allFiles.filter((file) => file.info.codec !== "av1")),
        [allFiles, config.allow_av1],
    );
    const [multiTaskArgs, setMultiTaskArgs] = useState<VideoTranscodeArgs | null>(initialTask?.args ?? null);

    const [loadingMultiArgs, setLoadingMultiArgs] = useState(false);
    const [inserting, setInserting] = useState(false);
    const abortControllerRef = useRef<AbortController>(null);
    const outputs = useRef(new Map<string, OutputItemRef>());

    useEffect(() => {
        if (!config.multi_in_one) return;
        if (files.length === 0) {
            setConfig((prev) => ({ ...prev, multi_in_one: false }));
            return;
        }
        if (
            initialTask &&
            files.length === initialTask.input.length &&
            files.every((file, index) => file.info === initialTask.input[index])
        ) {
            setLoadingMultiArgs(false);
            setMultiTaskArgs(initialTask.args);
            return;
        }

        let active = true;
        setLoadingMultiArgs(true);
        fetchMultiTaskInfo(files.map((file) => file.info))
            .then((args) => {
                if (active) {
                    setMultiTaskArgs((prev) => ({
                        ...args,
                        rotate: prev ? prev.rotate : args.rotate,
                        subtitle: prev?.subtitle ?? files[0].args.subtitle,
                        tran: prev?.tran ?? files[0].args.tran,
                        tran_inmediate: prev?.tran_inmediate ?? files[0].args.tran_inmediate,
                    }));
                    setLoadingMultiArgs(false);
                }
            })
            .catch(() => {
                if (active) setConfig((prev) => ({ ...prev, multi_in_one: false }));
            });
        return () => {
            active = false;
        };
    }, [config.multi_in_one, files, initialTask]);

    if (!settings) return <TaskSettingsStatus isError={isError} onCancel={onCancel} />;

    const duplicatePath = findDuplicatePath(files);
    const taskArgs = config.multi_in_one
        ? multiTaskArgs
            ? [multiTaskArgs]
            : []
        : files.map((file) => file.args);
    const editArgs = initialTask && taskArgs[0];
    const fixedStage = !!retry_task || !!edit_task?.linked;
    // Retries and linked subtitles keep the saved output base.
    const outputTask = config.only_subtitle && !fixedStage ? undefined : initialTask;
    const llmWorkerId = config.llm_worker_id ?? data?.llm_default;
    const llmWorker = data?.llm_workers.find((worker) => worker.id === llmWorkerId);
    const hasSubtitles = taskArgs.some((args) => !!args.subtitle);
    const hasTranslation = taskArgs.some((args) => !!args.tran);
    const pipeline = (args: VideoTranscodeArgs) => ({
        type: videoType(args, config.only_subtitle),
        transcode_worker_id: config.only_subtitle ? null : config.transcode_worker_id,
        whisper_worker_id: args.subtitle ? config.whisper_worker_id : null,
        llm_worker_id: args.tran ? llmWorker?.id : null,
    });
    const invalidTranslation = taskArgs.some(
        (args) => args.tran && (!args.subtitle || !isValidDestination([args.subtitle], args.tran)),
    );
    const lock =
        fixedStage && !subtitlesOnly && hasSubtitles
            ? "This video stage cannot include subtitles."
            : config.subtitle !== undefined && taskArgs.length > 0 && !hasSubtitles
              ? "Select a subtitle language."
              : invalidTranslation
                ? "Choose a different translation language."
                : ((config.only_subtitle ? health.whisper : health.video) ??
                  videoTaskLock(health, taskArgs, config.only_subtitle) ??
                  (config.only_subtitle
                      ? null
                      : mediaWorkerLock(data?.media_workers, "video", config.transcode_worker_id)) ??
                  (hasSubtitles
                      ? mediaWorkerLock(data?.media_workers, "whisper", config.whisper_worker_id)
                      : null) ??
                  (hasTranslation && !llmWorker ? "Choose an LLM worker." : null));
    const canSubmit =
        (config.only_subtitle || !!directory.value) &&
        files.length > 0 &&
        lock === null &&
        duplicatePath === undefined &&
        (!config.multi_in_one || (multiTaskArgs !== null && !loadingMultiArgs));

    const onCommit = () => {
        if (!canSubmit) return;
        setInserting(true);
        const onEnd = () => {
            setInserting(false);
            if (!initialTask) navigate("/dashboard");
            onClose();
        };

        if (initialTask || config.multi_in_one) {
            const output = outputs.current.get(files[0].info.path)?.get();
            if (!output) {
                setInserting(false);
                pushError("Output path is not set.");
                return;
            }
            submitTask(
                {
                    ...pipeline(taskArgs[0]),
                    input: files.map((f) => f.info),
                    output,
                    args: taskArgs[0],
                    settings: settings,
                },
                config.priority,
                edit_task?.uid,
                undefined,
                retry_task?.uid,
            ).then(
                () => {
                    pushMsg(
                        edit_task
                            ? "Video task updated."
                            : retry_task
                              ? subtitlesOnly
                                  ? "New subtitle task queued."
                                  : "New video task queued."
                              : "Inserted multi-input task successfully.",
                        "success",
                    );
                    onEnd();
                },
                () => setInserting(false),
            );
        } else {
            Promise.allSettled(
                files.map(async (file) => {
                    const output = outputs.current.get(file.info.path)?.get();
                    if (!output) {
                        const message = "Output path is not set for file: " + file.info.path;
                        pushError(message);
                        throw new Error(message);
                    }
                    return submitTask(
                        {
                            ...pipeline(file.args),
                            input: [file.info],
                            output,
                            args: file.args,
                            settings,
                        },
                        config.priority,
                    );
                }),
            ).then((results) => {
                const submitted = new Set(
                    files
                        .filter((_, index) => results[index].status === "fulfilled")
                        .map((file) => file.info.path),
                );
                if (submitted.size < files.length) {
                    pushMsg(
                        `Inserted ${submitted.size} tasks, ${files.length - submitted.size} tasks failed.`,
                        "error",
                    );
                    setFiles((prev) => prev.filter((file) => !submitted.has(file.info.path)));
                    setInserting(false);
                } else {
                    pushMsg(`Inserted ${files.length} tasks successfully.`, "success");
                    onEnd();
                }
            });
        }
    };

    const mergedDuration = config.multi_in_one
        ? files.reduce((total, file) => total + file.info.duration, 0)
        : undefined;

    function setMergedRotation(rotate: number | null) {
        setMultiTaskArgs((args) => args && { ...args, rotate });
    }

    function applyRotations(rotations: Map<string, number | null>) {
        setFiles((current) =>
            current.map((file) => {
                const rotate = rotations.get(file.info.path);
                return rotate === undefined ? file : { ...file, args: { ...file.args, rotate } };
            }),
        );
    }

    const renderOutput = ({ info, args }: VideoResponse) => {
        const merged = config.multi_in_one;
        const outputArgs = merged ? multiTaskArgs : args;
        if (!outputArgs) return "Checking compatibility…";
        const useSavedName =
            merged || (outputTask?.input.length === 1 && outputTask.input[0].path === info.path);
        return (
            <OutputItem
                file={{ info, args: outputArgs }}
                duration={mergedDuration ?? info.duration}
                setArgs={(args) => {
                    if (merged) setMultiTaskArgs(args);
                    else setFiles((prev) => prev.map((item) => (item.info === info ? { info, args } : item)));
                }}
                retryOutput={useSavedName ? outputTask?.output : undefined}
                maxBitrate={settings.max_bitrate_mb}
                output={directory.value}
                onlySubtitle={config.only_subtitle}
                ref={(item) => {
                    if (item) outputs.current.set(info.path, item);
                    else outputs.current.delete(info.path);
                }}
            />
        );
    };

    const cancel = inserting
        ? undefined
        : () => {
              abortControllerRef.current?.abort();
              onCancel();
          };

    const retryTitle = subtitlesOnly ? "Retry subtitle" : "Retry video";
    const title = edit_task ? "Edit task" : retry_task ? retryTitle : "Add video task(s)";
    return (
        <EditorDialog title={title} onClose={cancel}>
            <EditorContent layout="video">
                <FileSelector
                    type="video"
                    locked={!!initialTask}
                    duplicatePath={duplicatePath}
                    disable_remove={retry_task ? retry_task.input.length : 0}
                    config={config}
                    setConfig={setConfig}
                    files={allFiles}
                    visibleVideos={files}
                    mergedArgs={multiTaskArgs}
                    mergedDuration={mergedDuration}
                    maxBitrate={settings.max_bitrate_mb}
                    renderOutput={renderOutput}
                    setFiles={setFiles}
                    onInsert={async (paths) => {
                        abortControllerRef.current = new AbortController();
                        let newFiles = await probeInputs("video", paths, abortControllerRef.current.signal);
                        if (config.subtitle) {
                            newFiles = newFiles.map((file) => ({
                                ...file,
                                args: {
                                    ...file.args,
                                    subtitle: config.subtitle ?? null,
                                    tran: config.tran,
                                    tran_inmediate: config.tran_inmediate,
                                },
                            }));
                        }
                        setFiles((prev) => appendUniqueFiles(prev, newFiles));
                    }}
                    onAddNewCancel={() => abortControllerRef.current?.abort()}
                />
                <OutputIsland
                    directory={config.only_subtitle ? null : directory}
                    mergedOutput={config.multi_in_one && files.length > 0 && renderOutput(files[0])}
                >
                    {!config.multi_in_one && (
                        <RenameActions
                            getNames={() =>
                                files.map(({ info }) => {
                                    const item = outputs.current.get(info.path);
                                    if (!item) throw new Error(`Output for ${info.path} is not ready.`);
                                    return item.name;
                                })
                            }
                            onRename={(names) =>
                                names.forEach((name, index) =>
                                    outputs.current.get(files[index].info.path)?.setName(name),
                                )
                            }
                            onReset={() => outputs.current.forEach((item) => item.reset())}
                        />
                    )}
                </OutputIsland>
                <SettingsPart
                    rotation={
                        config.multi_in_one ? (
                            <SettingItemFrame title="Rotate" desc="Rotate the merged video.">
                                <RotateSelector
                                    value={multiTaskArgs?.rotate ?? null}
                                    disabled={!multiTaskArgs || loadingMultiArgs}
                                    onChange={setMergedRotation}
                                />
                            </SettingItemFrame>
                        ) : (
                            <RotateSetting
                                kind="Video"
                                files={files.map(({ info, args }) => ({
                                    path: info.path,
                                    rotate: args.rotate,
                                }))}
                                onApply={applyRotations}
                            />
                        )
                    }
                    linked={fixedStage}
                    llmWorker={llmWorker}
                    hasSubtitles={hasSubtitles}
                    hasTranslation={hasTranslation}
                    settings={settings}
                    setSettings={setSettings}
                    onReset={async (section) => {
                        const result = await refetchDefaults();
                        if (!result.isSuccess) return false;
                        const { overwrite, delete_source, retry, crf, cpu_used, ...video } = result.data;
                        const defaults = section === "settings" ? { overwrite, delete_source, retry } : video;
                        setSettings((current) => ({ ...(current ?? settings), ...defaults }));
                        if (section === "settings" && !config.only_subtitle) {
                            if (config.multi_in_one) setMergedRotation(null);
                            else applyRotations(new Map(files.map(({ info }) => [info.path, null])));
                        }
                        return true;
                    }}
                    updateArgs={(update) => {
                        if (config.multi_in_one) {
                            setMultiTaskArgs((prev) => prev && update(prev));
                        } else {
                            setFiles((prev) =>
                                prev.map((file) => ({ info: file.info, args: update(file.args) })),
                            );
                        }
                    }}
                    config={
                        editArgs
                            ? {
                                  ...config,
                                  subtitle:
                                      editArgs.subtitle ?? (config.subtitle === undefined ? undefined : null),
                                  tran: editArgs.tran,
                                  tran_inmediate: editArgs.tran_inmediate,
                              }
                            : config
                    }
                    setConfig={setConfig}
                />
            </EditorContent>
            <EditorActions
                action={edit_task ? "Save" : retry_task ? "Retry" : "Insert"}
                busy={inserting}
                canSubmit={canSubmit}
                lock={lock}
                onCancel={cancel}
                onCommit={onCommit}
            />
        </EditorDialog>
    );
}
