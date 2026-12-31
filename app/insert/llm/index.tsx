import { EditorDialog, EditorContent, EditorSettings } from "../editor_layout";
import EditorActions, { TaskSettingsStatus } from "../editor_actions";
import { Typography, Box, MenuItem, Select, TextField } from "@mui/material";

import { useState } from "react";
import { useNavigate } from "react-router";

import type { LLMTaskInfo } from "~/models/task";
import { useFunctionHealth, useHealthQuery } from "~/hooks/health";
import { Language, type LanguageKey } from "~/models/const";
import type { EditorProps, LLMResponse } from "../models";
import { pushMsg } from "~/components/error_popout";
import { LanguageSelector, isValidDestination } from "~/components/select";
import { PathField } from "~/components/path_dialog";
import WorkerSelector from "~/components/worker_selector";
import { SettingItemFrame, SettingSwitch, SettingsStatus } from "~/components/settings/frame";
import TranslationFields from "~/components/settings/translation";
import { useSettings, useTaskSettings } from "~/hooks/settings";
import { submitTask, getOutputPath, getOriginalLanguage } from "./function";
import FileSelector from "../file_selector";
import { appendUniqueFiles, findDuplicatePath } from "../file_paths";

export default function InsertLLMTaskDialog({
    retry_task,
    edit_task,
    onClose,
    onCancel,
}: EditorProps<LLMTaskInfo>) {
    const navigate = useNavigate();
    const { config, update, isError } = useSettings("translator");
    const { translator: lock } = useFunctionHealth();
    const { data: health } = useHealthQuery(false);
    const workers = health?.llm_workers ?? [];
    const initialTask = edit_task ?? retry_task;
    const retryUid = retry_task?.linked ? retry_task.uid : undefined;
    const { settings, isError: defaultsError } = useTaskSettings();
    const [overwriteDraft, setOverwrite] = useState(initialTask?.overwrite);
    const overwrite = overwriteDraft ?? settings?.overwrite;
    const [workerId, setWorkerId] = useState(initialTask?.worker_id);
    const worker = workers.find((item) => item.id === (workerId ?? health?.llm_default));
    const [inserting, setInserting] = useState(false);
    const [files, setFiles] = useState<LLMResponse[]>(() =>
        initialTask ? [[initialTask.input, initialTask.args.original]] : [],
    );
    const [destLang, setDestLang] = useState<LanguageKey | null>(initialTask?.args.destination ?? null);
    const [outputDir, setOutputDir] = useState(
        edit_task?.output.slice(0, edit_task.output.lastIndexOf("/") + 1) ?? "",
    );
    const [customName, setCustomName] = useState<string | null>(null);
    if (overwrite === undefined) return <TaskSettingsStatus isError={defaultsError} onCancel={onCancel} />;

    const savedName = edit_task?.output.split("/").pop() ?? "";
    const suffix = `.${edit_task?.args.destination}.srt`;
    const outputName =
        customName ??
        (destLang && savedName.endsWith(suffix)
            ? `${savedName.slice(0, -suffix.length)}.${destLang}.srt`
            : savedName);
    const output = `${outputDir}${outputDir.endsWith("/") ? "" : "/"}${outputName}`;
    const outputError =
        edit_task &&
        (!outputName.trim() || outputName.includes("/") || outputName === "." || outputName === ".."
            ? "Enter a file name without a directory."
            : output === edit_task.input
              ? "Choose an output different from the input file."
              : null);
    const originals = files.map(([, language]) => language);
    const invalidDestination = destLang !== null && !isValidDestination(originals, destLang);
    const destinationError = "Choose a target language that differs from every file’s original language.";

    const duplicatePath = findDuplicatePath(files);
    const canSubmit =
        files.length > 0 &&
        lock === null &&
        !!worker &&
        duplicatePath === undefined &&
        !outputError &&
        !!destLang &&
        !invalidDestination;

    const onCommit = () => {
        if (!canSubmit) return;
        setInserting(true);
        Promise.allSettled(
            files.map((file) =>
                submitTask(
                    {
                        input: file[0],
                        worker_id: worker.id,
                        overwrite,
                        args: {
                            original: file[1],
                            destination: destLang,
                        },
                        output: edit_task
                            ? output
                            : retry_task?.input === file[0] && retry_task.args.destination === destLang
                              ? retry_task.output
                              : getOutputPath(file[0], destLang),
                    },
                    edit_task?.uid,
                    retryUid,
                ),
            ),
        )
            .then((results) => {
                if (edit_task || retryUid) {
                    if (results[0].status === "fulfilled") {
                        pushMsg(retryUid ? "Stage requeued." : "Translation task updated.", "success");
                        onClose();
                    }
                    return;
                }
                const failed = files.filter((_, index) => results[index].status === "rejected");
                if (failed.length > 0) {
                    pushMsg(
                        `Submit ${files.length - failed.length} LLM task(s), ${failed.length} failed.`,
                        "error",
                    );
                    setFiles(failed);
                } else {
                    pushMsg(`Submit ${files.length} LLM task(s) successfully.`, "success");
                    onClose();
                    if (retry_task) navigate("/failed");
                    else navigate("/dashboard");
                }
            })
            .finally(() => setInserting(false));
    };

    const cancel = (edit_task || retryUid) && inserting ? undefined : onCancel;
    const title = edit_task ? "Edit Task" : retryUid ? "Retry Translation" : "Add Translation Task(s)";
    return (
        <EditorDialog title={title} onClose={cancel}>
            <EditorContent layout="translation">
                <FileSelector
                    type="llm"
                    locked={!!edit_task || !!retryUid}
                    duplicatePath={duplicatePath}
                    disable_remove={retry_task ? 1 : 0}
                    files={files}
                    setFiles={setFiles}
                    onInsert={async (paths) => {
                        if (typeof paths === "string") return;
                        const newFiles = paths.map(
                            (path) => [path, getOriginalLanguage(path)] as LLMResponse,
                        );
                        setFiles((prev) => appendUniqueFiles(prev, newFiles));
                    }}
                />
                <EditorSettings>
                    {edit_task && (
                        <>
                            <Box
                                sx={{
                                    display: "flex",
                                    gap: 2,
                                    pt: 2,
                                    flexDirection: { xs: "column", sm: "row" },
                                }}
                            >
                                <PathField
                                    label="Output Path"
                                    value={outputDir}
                                    onChange={setOutputDir}
                                    purpose="output"
                                />
                                <TextField
                                    fullWidth
                                    label="Output File Name"
                                    value={outputName}
                                    onChange={(event) => setCustomName(event.target.value)}
                                    error={!!outputError}
                                    helperText={outputError}
                                />
                            </Box>
                            <SettingItemFrame title="Original Language">
                                <Select
                                    value={originals[0]}
                                    onChange={(event) =>
                                        setFiles([[edit_task.input, event.target.value as LanguageKey]])
                                    }
                                    sx={{ width: 138, ml: 1 }}
                                >
                                    {Object.entries(Language).map(([code, name]) => (
                                        <MenuItem key={code} value={code}>
                                            {name}
                                        </MenuItem>
                                    ))}
                                </Select>
                            </SettingItemFrame>
                        </>
                    )}
                    <SettingSwitch
                        title="Overwrite"
                        desc="Overwrite the translated subtitle file if it already exists."
                        checked={overwrite}
                        disabled={inserting}
                        onChange={setOverwrite}
                    />
                    <SettingItemFrame title="Translate Language" layout="inline">
                        <LanguageSelector
                            kind="destination"
                            wide
                            org={originals}
                            value={destLang}
                            onChange={setDestLang}
                        />
                    </SettingItemFrame>
                    {invalidDestination && (
                        <Typography color="error" variant="body2" role="alert">
                            {destinationError}
                        </Typography>
                    )}
                    <WorkerSelector
                        kind="llm"
                        title="LLM worker"
                        workers={workers}
                        worker={worker}
                        disabled={inserting}
                        onChange={setWorkerId}
                    />
                    {config ? (
                        <TranslationFields config={config} update={update} embedded />
                    ) : (
                        <SettingsStatus name="Translator" isError={isError} />
                    )}
                </EditorSettings>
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
