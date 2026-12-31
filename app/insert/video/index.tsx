import { EditorDialog, EditorContent } from "../editor_layout";
import EditorActions, { TaskSettingsStatus } from "../editor_actions";
import { Paper } from "@mui/material";

import { useRef, useState, useEffect, useMemo } from "react";
import { useNavigate } from "react-router";

import type { VideoTaskInfo, VideoTranscodeArgs } from "~/models/task";
import { mediaWorkerLock, useFunctionHealth, useHealthQuery } from "~/hooks/health";
import type { EditorProps, VideoResponse, VideoInsertConfig } from "../models";
import { pushError, pushMsg } from "~/components/error_popout";
import { useOutputDirectory } from "~/components/path_dialog";
import { isValidDestination } from "~/components/select";
import { useTaskSettings } from "~/hooks/settings";
import { fetchMultiTaskInfo, videoTaskLock, videoType } from "./function";
import { probeInputs, submitTask } from "../media";
import FileSelector from "../file_selector";
import { appendUniqueFiles, findDuplicatePath } from "../file_paths";
import { SingleOutput, MultiOutput } from "./output";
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
    const retryUid = retry_task?.linked ? retry_task.uid : undefined;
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
        rotate: initialTask?.args.rotate ?? null,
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
    const outputRef = useRef<() => Record<string, string>>(null);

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
    const editArgs = (edit_task || retryUid) && taskArgs[0];
    // Linked subtitles keep the combined submission's output base, even on retry.
    const outputTask = config.only_subtitle && !initialTask?.linked ? undefined : initialTask;
    const llmWorkerId = config.llm_worker_id ?? data?.llm_default;
    const llmWorker = data?.llm_workers.find((worker) => worker.id === llmWorkerId);
    const hasSubtitles = taskArgs.some((args) => !!args.subtitle);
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
        initialTask?.linked && !subtitlesOnly && hasSubtitles
            ? "Edit subtitles on the separate subtitle stage."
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
                  (taskArgs.some((args) => args.tran) && !llmWorker ? "Choose an LLM worker." : null));
    const canSubmit =
        (config.only_subtitle || !!directory.value) &&
        files.length > 0 &&
        lock === null &&
        duplicatePath === undefined &&
        (!config.multi_in_one || (multiTaskArgs !== null && !loadingMultiArgs));

    const onCommit = () => {
        if (!canSubmit) return;
        setInserting(true);
        const output_path = outputRef.current?.();
        if (!output_path) {
            setInserting(false);
            pushError("Output path is not set or not tasks to insert.");
            return;
        }
        const onEnd = () => {
            setInserting(false);
            if (!edit_task) navigate(retry_task ? "/failed" : "/dashboard");
            onClose();
        };

        if (edit_task || retryUid || config.multi_in_one) {
            const output = config.multi_in_one ? output_path["path"] : output_path[files[0].info.path];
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
                retryUid,
            ).then(
                () => {
                    pushMsg(
                        edit_task
                            ? "Video task updated."
                            : retryUid
                              ? "Stage requeued."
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
                    const output = output_path[file.info.path];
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

    const cancel = inserting
        ? undefined
        : () => {
              abortControllerRef.current?.abort();
              onCancel();
          };

    const retryTitle = subtitlesOnly ? "Retry Subtitle" : "Retry Video";
    const title = edit_task ? "Edit Task" : retryUid ? retryTitle : "Add Video Task(s)";
    return (
        <EditorDialog title={title} onClose={cancel}>
            <EditorContent layout="video">
                <FileSelector
                    type="video"
                    locked={!!edit_task || !!retryUid}
                    duplicatePath={duplicatePath}
                    disable_remove={retry_task ? retry_task.input.length : 0}
                    config={config}
                    setConfig={setConfig}
                    files={allFiles}
                    visibleVideos={files}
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
                <Paper className="island">
                    {config.multi_in_one ? (
                        multiTaskArgs &&
                        files.length > 0 && (
                            <MultiOutput
                                directory={directory}
                                files={files}
                                args={multiTaskArgs}
                                setArgs={setMultiTaskArgs}
                                retryOutput={outputTask?.output}
                                onlySubtitle={config.only_subtitle}
                                settings={settings}
                                ref={outputRef}
                            />
                        )
                    ) : (
                        <SingleOutput
                            directory={directory}
                            retryTask={outputTask}
                            files={files}
                            setFiles={setFiles}
                            settings={settings}
                            onlySubtitle={config.only_subtitle}
                            ref={outputRef}
                        />
                    )}
                </Paper>
                <SettingsPart
                    linked={initialTask?.linked}
                    llmWorker={llmWorker}
                    hasSubtitles={hasSubtitles}
                    settings={settings}
                    setSettings={setSettings}
                    onReset={async (section) => {
                        const result = await refetchDefaults();
                        if (!result.isSuccess) return false;
                        const { overwrite, delete_source, retry, crf, cpu_used, ...video } = result.data;
                        const defaults = section === "settings" ? { overwrite, delete_source, retry } : video;
                        setSettings((current) => ({ ...(current ?? settings), ...defaults }));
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
                                  rotate: editArgs.rotate,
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
                editing={!!edit_task}
                retrying={!!retryUid}
                busy={inserting}
                canSubmit={canSubmit}
                lock={lock}
                onCancel={cancel}
                onCommit={onCommit}
            />
        </EditorDialog>
    );
}
