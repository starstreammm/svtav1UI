import Dialog from "~/components/action_dialog";
import {
    DialogTitle,
    DialogContent,
    DialogActions,
    Button,
    Typography,
    Divider,
    Switch,
    Box,
} from '@mui/material';
import UndoRoundedIcon from '@mui/icons-material/UndoRounded';
import DriveFileRenameOutlineRoundedIcon from '@mui/icons-material/DriveFileRenameOutlineRounded';

import { useState, useEffect, useRef } from 'react';
import { useNavigate } from "react-router";

import type { ImageInfo, ImageTaskInfo } from "~/models/task";
import type { ImageWaiting } from "~/models/waiting";
import type { TranscodeSettings } from '~/models/settings';
import type { ImageInsertConfig } from "../models";
import useLocalStorage from '~/hooks/storage';
import { useFunctionHealth } from "~/hooks/health";
import { EtaText, getEta } from "~/hooks/eta";
import { pushMsg } from '~/components/error_popout';
import { NobarOverflow, ColumnWidth } from "~/components/frame";
import PathSelector from "~/components/pathselector";
import { SettingItemFrame } from "~/routes/settings/components/frame";
import { SettingSlider } from "~/routes/settings/components/slider";
import { defaultTranscodeConfig } from "~/routes/settings/default";
import { fetchTranscodeSettings } from "~/routes/settings/function";
import { fetchTaskInfo, fetchBatchTaskInfo, submitTask } from "./function";
import InputPart from "../file_selector";
import { appendUniqueFiles, findDuplicatePath } from "../file_paths";
import { BatchRenameDialog, ResetDefaultNameDialog } from "../rename";
import ImageRotateDialog from "./rotate";

export default function ImageInsertTaskDialog({
    retry_task,
    edit_task,
    onClose,
    onCancel,
}: {
    retry_task?: ImageTaskInfo;
    edit_task?: ImageWaiting;
    onClose: () => void;
    onCancel: () => void;
}) {
    // const
    const navigate = useNavigate();
    const { image: lock } = useFunctionHealth();

    // data 
    const initialTask = edit_task ?? retry_task;
    const [output, setOutput] = useLocalStorage(initialTask ? null : "outputPath", initialTask?.output ?? "local", "local");
    const [settings, setSettings] = useState<TranscodeSettings>(initialTask?.settings ?? defaultTranscodeConfig);
    const [config, setConfig] = useState<ImageInsertConfig>({ priority: false });
    const [files, setFiles] = useState<ImageInfo[]>(initialTask?.input ?? []);
    const [args, setArgs] = useState(initialTask?.args);
    const { crf, cpu_used } = args ?? settings;
    const [eta, setEta] = useState<number>(-1);
    const [batchRename, setBatchRename] = useState(false);
    const [resetRename, setResetRename] = useState(false);
    const [rotate, setRotate] = useState(false);
    const abortControllerRef = useRef<AbortController>(null);


    useEffect(() => {
        if (files.length === 0)
            setEta(-1);
        else {
            getEta({
                input: files,
                args: { crf, cpu_used },
                output: "",
                settings: settings,
            } satisfies ImageTaskInfo).then((eta) => setEta(eta));
        }
    }, [files, cpu_used, crf]);

    // state 
    const [inserting, setInserting] = useState(false);
    const [addingFiles, setAddingFiles] = useState(false);

    useEffect(() => {
        if (!initialTask)
            fetchTranscodeSettings().then(setSettings);
    }, [initialTask]);


    const duplicatePath = findDuplicatePath(files);
    const canSubmit = lock === null && !addingFiles && files.length > 0 && duplicatePath === undefined;

    const onCommit = () => {
        if (!canSubmit) return;
        setInserting(true);
        abortControllerRef.current = new AbortController();
        submitTask(
            {
                input: files,
                output: output,
                args: { crf, cpu_used },
                settings: settings,
            },
            config.priority,
            abortControllerRef.current,
            edit_task?.uid,
        ).then(() => {
            if (edit_task) {
                pushMsg("Image task updated.", "success");
                onClose();
                return;
            }
            pushMsg(`Image task with ${files.length} images inserted successfully.`, "success");
            onClose();
            if (retry_task)
                navigate("/failed");
            else
                navigate("/running");
        }, () => setInserting(false));
    }

    return (
        <Dialog open fullScreen onClose={() => {
            if (edit_task && inserting) return;
            abortControllerRef.current?.abort();
            onCancel();
        }}>
            <DialogTitle>
                <Typography variant="h4" sx={{ fontWeight: "bold" }}>
                    {edit_task ? "Edit Image Task" : "Insert Task"}
                </Typography>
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
                    <ColumnWidth width="38%">
                        <InputPart
                            type="image"
                            duplicatePath={duplicatePath}
                            onAddingChange={setAddingFiles}
                            disable_remove={retry_task?.input.length ?? 0}
                            files={files}
                            setFiles={setFiles}
                            onInsert={async (paths) => {
                                let newFiles: ImageInfo[];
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
                                setFiles(prev => appendUniqueFiles(prev, newFiles));
                            }}
                            onAddNewCancel={() => abortControllerRef.current?.abort()}
                        />
                    </ColumnWidth>
                    <Divider orientation="vertical" flexItem />
                    <ColumnWidth>
                        <NobarOverflow>
                            <Box sx={{ display: "flex", alignItems: "center", mb: 3, gap: 3 }}>
                                <Typography variant="h6" sx={{ fontWeight: "bold" }}>
                                    Set Output Path
                                </Typography>
                                <EtaText eta={eta} title="Total ETA: " />
                                {batchRename &&
                                    <BatchRenameDialog
                                        onClose={() => setBatchRename(false)}
                                        filesName={() => files.map((file, index) => {
                                            const setName = (newName: string | ((prev: string) => string)) => {
                                                let newNameStr: string = file.output_name;
                                                if (typeof newName === "function")
                                                    newNameStr = newName(file.output_name);
                                                else
                                                    newNameStr = newName;
                                                setFiles((prev) => {
                                                    const newFiles = [...prev];
                                                    newFiles[index] = { ...newFiles[index], output_name: newNameStr };
                                                    return newFiles;
                                                })
                                            }
                                            return [file.output_name, setName];
                                        })}
                                    />
                                }
                                <Button
                                    size="small"
                                    variant="contained"
                                    color="primary"
                                    sx={{ my: -2 }}
                                    startIcon={<DriveFileRenameOutlineRoundedIcon />}
                                    onClick={() => setBatchRename(true)}
                                >
                                    Batch Rename
                                </Button>
                                {resetRename &&
                                    <ResetDefaultNameDialog
                                        onClose={(reset) => {
                                            setResetRename(false);
                                            if (reset)
                                                setFiles((prev) => prev.map((file) => ({
                                                    ...file,
                                                    output_name: file.path
                                                        .slice(file.path.lastIndexOf("/") + 1)
                                                        .replace(/\.[^/.]+$/, ""),
                                                })));
                                        }}
                                    />
                                }
                                <Button
                                    size="small"
                                    variant="outlined"
                                    color="secondary"
                                    sx={{ my: -2, mr: 3 }}
                                    startIcon={<UndoRoundedIcon />}
                                    onClick={() => setResetRename(true)}
                                >
                                    Reset Default Name
                                </Button>
                            </Box>
                            <PathSelector
                                label="Output Path"
                                value={output}
                                onClose={setOutput}
                                type="dir"
                                addDir
                            />
                            <Divider sx={{ mt: 3 }} />
                            <Typography variant="h6" sx={{ fontWeight: "bold", mt: 3 }}>
                                Settings
                            </Typography>
                            <SettingItemFrame title="Priority" desc="Move this task to the front of the queue.">
                                <Switch
                                    checked={config.priority}
                                    onChange={(e) => setConfig({ priority: e.target.checked })}
                                />
                            </SettingItemFrame>
                            <SettingItemFrame title="Overwrite" desc="Overwrite the output file if it already exists.">
                                <Switch
                                    checked={settings.overwrite}
                                    onChange={(e) => setSettings({ ...settings, overwrite: e.target.checked })}
                                />
                            </SettingItemFrame>
                            <SettingItemFrame title="Delete Source File" desc="Delete the source file after successful processing.">
                                <Switch
                                    checked={settings.delete_source}
                                    onChange={(e) => setSettings({ ...settings, delete_source: e.target.checked })}
                                />
                            </SettingItemFrame>
                            <SettingItemFrame title="Retry" desc="Number of times to retry a failed task.">
                                <SettingSlider
                                    value={settings.retry}
                                    onChange={retry => setSettings({ ...settings, retry })}
                                    min={0}
                                    max={8}
                                    step={1}
                                    field={false}
                                    field_width={false}
                                />
                            </SettingItemFrame>
                            <SettingItemFrame title="CRF" desc="Constant Rate Factor, lower is better quality.">
                                <SettingSlider
                                    value={crf}
                                    onChange={(v) => {
                                        setArgs({ crf: v, cpu_used });
                                        setSettings({ ...settings, crf: v });
                                    }}
                                    min={-1}
                                    max={36}
                                    step={1}
                                    field
                                />
                            </SettingItemFrame>
                            <SettingItemFrame title="cpu_used" desc="Encoding quality, lower is slower but better quality.">
                                <SettingSlider
                                    value={cpu_used}
                                    onChange={(v) => {
                                        setArgs({ crf, cpu_used: v });
                                        setSettings({ ...settings, cpu_used: v });
                                    }}
                                    min={0}
                                    max={16}
                                    step={1}
                                    field
                                />
                            </SettingItemFrame>
                            {rotate &&
                                <ImageRotateDialog
                                    images={files}
                                    setImages={setFiles}
                                    onClose={() => setRotate(false)}
                                />
                            }
                            <SettingItemFrame title="Rotate" desc="Rotate the image.">
                                <Button
                                    variant="contained"
                                    onClick={() => setRotate(true)}
                                >
                                    Open Rotate Dialog
                                </Button>
                            </SettingItemFrame>
                        </NobarOverflow>
                    </ColumnWidth>
                </Box>
            </DialogContent>
            <DialogActions sx={{ pb: 3, pr: 3, gap: 1 }}>
                {edit_task && files.length === 0 &&
                    <Typography role="status" color="text.secondary">Add at least one image to save.</Typography>
                }
                {lock && <Typography role="status" color="text.secondary">{lock}</Typography>}
                <Button
                    variant="outlined"
                    disabled={!!edit_task && inserting}
                    onClick={() => {
                        abortControllerRef.current?.abort();
                        onCancel();
                    }}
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
