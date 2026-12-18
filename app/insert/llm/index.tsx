import Dialog from "~/components/action_dialog";
import {
    DialogTitle,
    DialogContent,
    DialogActions,
    Button,
    Typography,
    Divider,
    Box,
    MenuItem,
    Select,
    TextField,
} from '@mui/material';

import { useState } from 'react';
import { useNavigate } from "react-router";

import type { LLMTaskInfo } from "~/models/task";
import type { LLMWaiting } from "~/models/waiting";
import { useFunctionHealth } from "~/hooks/health";
import { Language, type LanguageKey } from '~/models/const';
import type { LLMResponse } from "../models";
import { pushMsg } from "~/components/error_popout";
import { NobarOverflow, ColumnWidth } from "~/components/frame";
import { DestLangSelector, isValidDestination } from "~/components/select";
import PathSelector from "~/components/pathselector";
import { SettingItemFrame } from "~/routes/settings/components/frame";
import { LLMSettingPage } from "~/routes/settings/llm_settings";
import { submitTask, getOutputPath, getOriginalLanguage } from "./function";
import InputPart from "../file_selector";
import { appendUniqueFiles, findDuplicatePath } from "../file_paths";


export default function InsertLLMTaskDialog({
    retry_task,
    edit_task,
    onClose,
    onCancel,
}: {
    retry_task?: LLMTaskInfo;
    edit_task?: LLMWaiting;
    onClose: () => void;
    onCancel: () => void
}) {
    const navigate = useNavigate();
    const { translator: lock } = useFunctionHealth();
    const initialTask = edit_task ?? retry_task;
    const [inserting, setInserting] = useState(false);
    const [files, setFiles] = useState<LLMResponse[]>(() =>
        initialTask ? [[initialTask.input, initialTask.args.original]] : []
    );
    const [destLang, setDestLang] = useState<LanguageKey | null>(initialTask?.args.destination ?? null);
    const [outputDir, setOutputDir] = useState(edit_task?.output.slice(0, edit_task.output.lastIndexOf("/") + 1) ?? "");
    const [customName, setCustomName] = useState<string | null>(null);
    const savedName = edit_task?.output.split("/").pop() ?? "";
    const suffix = `.${edit_task?.args.destination}.srt`;
    const outputName = customName ?? (destLang && savedName.endsWith(suffix)
        ? `${savedName.slice(0, -suffix.length)}.${destLang}.srt`
        : savedName);
    const output = `${outputDir}${outputDir.endsWith("/") ? "" : "/"}${outputName}`;
    const outputError = edit_task && (
        !outputName.trim() || outputName.includes("/") || outputName === "." || outputName === ".."
            ? "Enter a file name without a directory."
            : output === edit_task.input ? "Choose an output different from the input file." : null
    );
    const originals = files.map(([, language]) => language);
    const invalidDestination = destLang !== null && !isValidDestination(originals, destLang);
    const destinationError = "Choose a target language that differs from every file’s original language.";

    const duplicatePath = findDuplicatePath(files);
    const canSubmit = files.length > 0 && lock === null && duplicatePath === undefined &&
        !outputError && !!destLang && !invalidDestination;

    const onCommit = () => {
        if (!canSubmit) return;
        setInserting(true);
        Promise.allSettled(files.map((file) => submitTask({
            input: file[0],
            args: {
                original: file[1],
                destination: destLang,
            },
            output: edit_task ? output
                : retry_task?.input === file[0] && retry_task.args.destination === destLang
                    ? retry_task.output
                    : getOutputPath(file[0], destLang),
        }, edit_task?.uid))).then((results) => {
            if (edit_task) {
                if (results[0].status === "fulfilled") {
                    pushMsg("Translation task updated.", "success");
                    onClose();
                }
                return;
            }
            const failed = files.filter((_, index) => results[index].status === "rejected");
            if (failed.length > 0) {
                pushMsg(`Submit ${files.length - failed.length} LLM task(s), ${failed.length} failed.`, "error");
                setFiles(failed);
            }
            else {
                pushMsg(`Submit ${files.length} LLM task(s) successfully.`, "success");
                onClose();
                if (retry_task)
                    navigate("/failed");
                else
                    navigate("/running");
            }
        }).finally(() => setInserting(false));
    }

    return (
        <Dialog open fullScreen onClose={edit_task && inserting ? undefined : onCancel}>
            <DialogTitle>
                <Typography variant="h4" sx={{ fontWeight: "bold" }}>
                    {edit_task ? "Edit LLM Task" : "Insert LLM Task"}
                </Typography>
            </DialogTitle>
            <DialogContent sx={{ p: 0 }}>
                <Box sx={{
                    display: "flex",
                    flexDirection: "row",
                    width: "100%",
                    height: "100%",
                    gap: 1,
                    px: 1,
                }}>
                    <ColumnWidth>
                        <InputPart
                            type="llm"
                            locked={!!edit_task}
                            duplicatePath={duplicatePath}
                            disable_remove={retry_task ? 1 : 0}
                            files={files}
                            setFiles={setFiles}
                            onInsert={async (paths) => {
                                if (typeof paths === "string") return;
                                const newFiles = paths.map((path) => [path, getOriginalLanguage(path)] as LLMResponse);
                                setFiles(prev => appendUniqueFiles(prev, newFiles));
                            }}
                        />
                    </ColumnWidth>
                    <Divider orientation="vertical" flexItem />
                    <ColumnWidth width="63%">
                        <NobarOverflow>
                            {edit_task && <>
                                <Box sx={{ display: "flex", gap: 2, px: 3, pt: 2 }}>
                                    <PathSelector
                                        label="Output Path"
                                        value={outputDir}
                                        onClose={setOutputDir}
                                        type="dir"
                                        addDir
                                    />
                                    <TextField
                                        fullWidth
                                        label="Output File Name"
                                        value={outputName}
                                        onChange={event => setCustomName(event.target.value)}
                                        error={!!outputError}
                                        helperText={outputError}
                                    />
                                </Box>
                                <SettingItemFrame title="Original Language">
                                    <Select
                                        value={originals[0]}
                                        onChange={event => setFiles([[edit_task.input, event.target.value as LanguageKey]])}
                                        sx={{ width: 138, ml: 1 }}
                                    >
                                        {Object.entries(Language).map(([code, name]) =>
                                            <MenuItem key={code} value={code}>{name}</MenuItem>
                                        )}
                                    </Select>
                                </SettingItemFrame>
                            </>}
                            <SettingItemFrame title="Translate Language">
                                <DestLangSelector
                                    org={originals}
                                    value={destLang}
                                    onChange={(value) => setDestLang(value)}
                                />
                            </SettingItemFrame>
                            {invalidDestination &&
                                <Typography color="error" variant="body2" role="alert">
                                    {destinationError}
                                </Typography>
                            }
                            <LLMSettingPage embedded />
                        </NobarOverflow>
                    </ColumnWidth>
                </Box>
            </DialogContent>
            <DialogActions sx={{ pb: 3, pr: 3, gap: 1 }}>
                {lock && <Typography role="status" color="text.secondary">{lock}</Typography>}
                <Button disabled={!!edit_task && inserting} onClick={onCancel} variant="outlined">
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
