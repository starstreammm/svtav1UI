import Dialog from "~/components/action_dialog";
import {
    DialogTitle,
    DialogContent,
    DialogActions,
    Button,
    Typography,
    Divider,
    Box,
} from '@mui/material';

import { useRef, useState, useEffect } from 'react';
import { useNavigate } from "react-router";

import type { VideoTaskInfo, VideoTranscodeArgs } from '~/models/task';
import type { VideoWaiting } from "~/models/waiting";
import type { TranscodeSettings } from '~/models/settings';
import { useFunctionHealth } from "~/hooks/health";
import type { VideoResponse, VideoInsertConfig } from "../models";
import { pushError, pushMsg } from '~/components/error_popout';
import { isValidDestination } from "~/components/select";
import { ColumnWidth } from "~/components/frame";
import { fetchTranscodeSettings } from "~/routes/settings/function";
import { defaultTranscodeConfig } from "~/routes/settings/default";
import { fetchTaskInfo, fetchMultiTaskInfo, submitTask, fetchBatchTaskInfo, videoTaskLock } from "./function";
import InputPart from "../file_selector";
import { appendUniqueFiles, findDuplicatePath } from "../file_paths";
import { SingleOutput, MultiOutput } from "./output";
import SettingsPart from "./settings";

export default function VideoInsertTaskDialog({
    retry_task,
    edit_task,
    onClose,
    onCancel,
}: {
    retry_task?: VideoTaskInfo;
    edit_task?: VideoWaiting;
    onClose: () => void;
    onCancel: () => void;
}) {
    // const
    const navigate = useNavigate();
    const health = useFunctionHealth();
    const initialTask = edit_task ?? retry_task;
    const subtitlesOnly = initialTask ? initialTask.args.video_br <= 0 : health.video !== null;

    // data 
    const [settings, setSettings] = useState<TranscodeSettings>(initialTask?.settings ?? defaultTranscodeConfig);
    const [config, setConfig] = useState<VideoInsertConfig>(() => ({
        priority: false,
        multi_in_one: (initialTask?.input.length ?? 0) > 1,
        only_subtitle: subtitlesOnly,
        allow_av1: subtitlesOnly || initialTask?.input.some(file => file.codec === "av1") === true,
        rotate: initialTask?.args.rotate ?? null,
        subtitle: initialTask?.args.subtitle ?? (subtitlesOnly ? null : undefined),
        tran: initialTask?.args.tran ?? null,
        tran_inmediate: initialTask?.args.tran_inmediate ?? false,
    }));
    const [files, setFiles] = useState<VideoResponse[]>(() =>
        initialTask?.input.map(info => ({ info, args: initialTask.args })) ?? []
    );
    const [multiTaskArgs, setMultiTaskArgs] = useState<VideoTranscodeArgs | null>(initialTask?.args ?? null);

    // state 
    const [loadingMultiArgs, setLoadingMultiArgs] = useState(false);
    const [inserting, setInserting] = useState(false);
    const abortControllerRef = useRef<AbortController>(null);
    const outputRef = useRef<() => Record<string, string>>(null);

    useEffect(() => {
        if (!initialTask)
            fetchTranscodeSettings().then(setSettings);
    }, [initialTask]);

    useEffect(() => {
        if (!config.multi_in_one) return;
        if (files.length === 0) {
            setConfig(prev => ({ ...prev, multi_in_one: false }));
            return;
        }
        if (initialTask && files.length === initialTask.input.length &&
            files.every((file, index) => file.info === initialTask.input[index])) {
            setLoadingMultiArgs(false);
            setMultiTaskArgs(initialTask.args);
            return;
        }

        let active = true;
        setLoadingMultiArgs(true);
        fetchMultiTaskInfo(files.map(file => file.info))
            .then(args => {
                if (active) {
                    setMultiTaskArgs(args);
                    setLoadingMultiArgs(false);
                }
            })
            .catch(() => {
                if (active) setConfig(prev => ({ ...prev, multi_in_one: false }));
            });
        return () => { active = false; };
    }, [config.multi_in_one, files, initialTask]);


    const duplicatePath = findDuplicatePath(files);
    const selectedArgs = config.multi_in_one
        ? (multiTaskArgs ? [multiTaskArgs] : [])
        : files.map(file => file.args);
    const taskArgs = config.only_subtitle
        ? selectedArgs.map(args => ({ ...args, video_br: 0 }))
        : selectedArgs;
    const editArgs = edit_task && selectedArgs[0];
    const invalidTranslation = editArgs?.tran &&
        (!editArgs.subtitle || !isValidDestination([editArgs.subtitle], editArgs.tran));
    const hasInput = files.some(file => config.allow_av1 || file.info.codec !== "av1");
    const lock = invalidTranslation
        ? "Choose a different translation language."
        : !config.only_subtitle && editArgs && editArgs.video_br <= 0
            ? "Set a positive video bitrate in Edit Task to enable video encoding."
            : (config.only_subtitle ? health.translator : health.video) ?? videoTaskLock(health, taskArgs);
    const canSubmit = hasInput && lock === null && duplicatePath === undefined &&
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
            if (!edit_task)
                navigate(retry_task ? "/failed" : "/running");
            onClose();
        };

        if (edit_task || config.multi_in_one) {
            const output = config.multi_in_one ? output_path["path"] : output_path[files[0].info.path];
            if (!output) {
                setInserting(false);
                pushError("Output path is not set.");
                return;
            }
            submitTask(
                {
                    input: files.map(f => f.info),
                    output,
                    args: taskArgs[0],
                    settings: settings,
                },
                config.priority,
                edit_task?.uid,
            ).then(() => {
                pushMsg(edit_task ? "Video task updated." : "Inserted multi-input task successfully.", "success");
                onEnd();
            }, () => setInserting(false));
        }
        else {
            Promise.allSettled(files.map((file, index) => {
                if (!output_path[file.info.path]) {
                    pushError("Output path is not set for file: " + file.info.path);
                    return Promise.reject("Output path is not set for file: " + file.info.path);
                }
                else {
                    return submitTask(
                        {
                            input: [file.info],
                            output: output_path[file.info.path],
                            args: taskArgs[index],
                            settings: settings,
                        },
                        config.priority,
                    );
                }
            })).then((results) => {
                let failed: VideoResponse[] = [];
                results.map((result, index) => {
                    if (result.status === "rejected")
                        failed.push(files[index]);
                });
                if (failed.length > 0) {
                    pushMsg(`Inserted ${files.length - failed.length} tasks, ${failed.length} tasks failed.`, "error");
                    setFiles(failed);
                }
                else {
                    pushMsg(`Inserted ${files.length} tasks successfully.`, "success");
                    onEnd();
                }
            }).finally(() => setInserting(false));
        }
    }


    return (
        <Dialog open fullScreen onClose={() => {
            if (inserting) return;
            abortControllerRef.current?.abort();
            onCancel();
        }}>
            <DialogTitle sx={{ fontWeight: "bold", fontSize: "h5.fontSize" }}>
                {edit_task ? "Edit Video Task" : "Insert Task"}
            </DialogTitle>
            <DialogContent sx={{ p: 0 }}>
                <Box sx={{
                    display: "flex",
                    flexDirection: "row",
                    width: "100vw",
                    height: "100%",
                    gap: 1,
                    px: 1,
                }}>
                    <ColumnWidth width="36%">
                        <InputPart
                            type="video"
                            locked={!!edit_task}
                            duplicatePath={duplicatePath}
                            disable_remove={retry_task ? retry_task.input.length : 0}
                            config={config}
                            setConfig={setConfig}
                            files={files}
                            setFiles={setFiles}
                            onInsert={async (paths) => {
                                let newFiles: VideoResponse[];
                                if (typeof paths === "string") {
                                    abortControllerRef.current = new AbortController();
                                    newFiles = await fetchBatchTaskInfo(paths, abortControllerRef.current);
                                }
                                else {
                                    const results = await Promise.allSettled(
                                        [...new Set(paths)].map(path => fetchTaskInfo(path))
                                    );
                                    newFiles = results.filter(result => result.status === "fulfilled").map(result => result.value);
                                }
                                if (config.subtitle) {
                                    newFiles = newFiles.map(file => ({
                                        ...file,
                                        args: { ...file.args, subtitle: config.subtitle ?? null, tran: config.tran, tran_inmediate: config.tran_inmediate },
                                    }));
                                }
                                setFiles(prev => appendUniqueFiles(prev, newFiles));
                            }}
                            onAddNewCancel={() => abortControllerRef.current?.abort()}
                        />
                    </ColumnWidth>
                    <Divider orientation="vertical" />
                    <ColumnWidth>
                        {config.multi_in_one
                            ? multiTaskArgs && files.length > 0 && <MultiOutput
                                files={files}
                                args={multiTaskArgs}
                                setArgs={setMultiTaskArgs}
                                retryOutput={initialTask?.output}
                                onlySubtitle={config.only_subtitle}
                                settings={settings}
                                ref={outputRef}
                            />
                            : <SingleOutput
                                retryTask={initialTask}
                                files={files}
                                setFiles={setFiles}
                                settings={settings}
                                config={config}
                                ref={outputRef}
                            />
                        }
                    </ColumnWidth>
                    <Divider orientation="vertical" />
                    <ColumnWidth width="28%">
                        <SettingsPart
                            settings={settings}
                            setSettings={setSettings}
                            updateArgs={update => {
                                if (config.multi_in_one) {
                                    setMultiTaskArgs(prev => prev && update(prev));
                                }
                                else {
                                    setFiles(prev => prev.map(file => ({ info: file.info, args: update(file.args) })));
                                }
                            }}
                            config={editArgs ? {
                                ...config,
                                rotate: editArgs.rotate,
                                subtitle: editArgs.subtitle ?? (config.subtitle === undefined ? undefined : null),
                                tran: editArgs.tran,
                                tran_inmediate: editArgs.tran_inmediate,
                            } : config}
                            setConfig={setConfig}
                        />
                    </ColumnWidth>
                </Box>
            </DialogContent>
            <DialogActions sx={{ pb: 3, pr: 3, gap: 1 }}>
                {lock && <Typography role="status" color="text.secondary">{lock}</Typography>}
                <Button
                    variant="outlined"
                    onClick={() => {
                        abortControllerRef.current?.abort();
                        onCancel();
                    }}
                    disabled={inserting}
                >
                    Cancel
                </Button>
                <Button
                    variant="contained"
                    data-dialog-confirm onClick={onCommit}
                    disabled={!canSubmit}
                    loading={inserting}
                    loadingPosition="end"
                >
                    {edit_task ? "Save" : "Insert"}
                </Button>
            </DialogActions>
        </Dialog >
    );
}
