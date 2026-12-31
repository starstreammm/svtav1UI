import { EditorDialog, EditorContent, EditorSettings } from "../editor_layout";
import EditorActions, { TaskSettingsStatus } from "../editor_actions";
import { Button, Typography, Paper } from "@mui/material";
import { useMemo, useState, useRef } from "react";
import { useNavigate } from "react-router";

import type { ImageInfo, ImageTaskInfo } from "~/models/task";
import type { EditorProps } from "../models";
import { mediaWorkerLock, useFunctionHealth, useHealthQuery } from "~/hooks/health";
import { pushMsg } from "~/components/error_popout";
import { useOutputDirectory } from "~/components/path_dialog";
import WorkerSelector from "~/components/worker_selector";
import { SettingItemFrame, SettingSwitch } from "~/components/settings/frame";
import { OutputPolicy, PhotoSettings, RetrySetting } from "~/components/settings/transcode";
import { useTaskSettings } from "~/hooks/settings";
import { probeInputs, submitTask } from "../media";
import FileSelector from "../file_selector";
import { appendUniqueFiles, findDuplicatePath, isAvif } from "../file_paths";
import { defaultStem, RenameActions } from "../rename";
import OutputTitle from "../output_title";
import ImageRotateDialog from "./rotate";

export default function ImageInsertTaskDialog({
    retry_task,
    edit_task,
    onClose,
    onCancel,
}: EditorProps<ImageTaskInfo>) {
    const navigate = useNavigate();
    const { image } = useFunctionHealth();
    const { data } = useHealthQuery(false);

    const initialTask = edit_task ?? retry_task;
    const directory = useOutputDirectory("output", initialTask?.output);
    const { settings, setSettings, isError } = useTaskSettings(initialTask?.settings);
    const [priority, setPriority] = useState(false);
    const [workerId, setWorkerId] = useState(initialTask?.transcode_worker_id ?? null);
    const lock = image ?? mediaWorkerLock(data?.media_workers, "photo", workerId);
    const [allFiles, setFiles] = useState<ImageInfo[]>(initialTask?.input ?? []);
    const [showAvif, setShowAvif] = useState(() => initialTask?.input.some(isAvif) ?? false);
    const files = useMemo(
        () => (showAvif ? allFiles : allFiles.filter((file) => !isAvif(file))),
        [allFiles, showAvif],
    );
    const requiredPaths = useMemo(() => new Set(retry_task?.input.map((file) => file.path)), [retry_task]);
    const [args, setArgs] = useState(initialTask?.args);
    const [rotate, setRotate] = useState(false);
    const abortControllerRef = useRef<AbortController>(null);

    const [inserting, setInserting] = useState(false);
    const [addingFiles, setAddingFiles] = useState(false);

    if (!settings) return <TaskSettingsStatus isError={isError} onCancel={onCancel} />;

    const { crf, cpu_used } = args ?? settings;
    const duplicatePath = findDuplicatePath(files);
    const canSubmit =
        !!directory.value && lock === null && !addingFiles && files.length > 0 && duplicatePath === undefined;

    function applyPhotoEdits(edited: ImageInfo[]) {
        const byPath = new Map(edited.map((file) => [file.path, file]));
        setFiles((current) => current.map((file) => byPath.get(file.path) ?? file));
    }

    const onCommit = () => {
        if (!canSubmit) return;
        setInserting(true);
        abortControllerRef.current = new AbortController();
        submitTask(
            {
                type: "photo",
                transcode_worker_id: workerId,
                input: files,
                output: directory.value,
                args: { crf, cpu_used },
                settings: settings,
            },
            priority,
            edit_task?.uid,
            abortControllerRef.current.signal,
        ).then(
            () => {
                if (edit_task) {
                    pushMsg("Image task updated.", "success");
                    onClose();
                    return;
                }
                pushMsg(`Image task with ${files.length} images inserted successfully.`, "success");
                onClose();
                if (retry_task) navigate("/failed");
                else navigate("/dashboard");
            },
            () => setInserting(false),
        );
    };

    const cancel =
        edit_task && inserting
            ? undefined
            : () => {
                  abortControllerRef.current?.abort();
                  onCancel();
              };

    return (
        <EditorDialog title={edit_task ? "Edit Task" : "Add Photo Task(s)"} onClose={cancel}>
            <EditorContent layout="photo">
                <FileSelector
                    type="image"
                    duplicatePath={duplicatePath}
                    onAddingChange={setAddingFiles}
                    requiredPaths={requiredPaths}
                    showAvif={showAvif}
                    setShowAvif={setShowAvif}
                    files={allFiles}
                    visibleImages={files}
                    setFiles={setFiles}
                    onInsert={async (paths) => {
                        abortControllerRef.current = new AbortController();
                        const newFiles = await probeInputs("image", paths, abortControllerRef.current.signal);
                        setFiles((prev) => appendUniqueFiles(prev, newFiles));
                    }}
                    onAddNewCancel={() => abortControllerRef.current?.abort()}
                />
                <Paper className="island">
                    <OutputTitle directory={directory}>
                        <RenameActions
                            getNames={() => files.map((file) => file.output_name)}
                            onRename={(names) =>
                                applyPhotoEdits(
                                    files.map((file, index) => ({
                                        ...file,
                                        output_name: names[index] ?? file.output_name,
                                    })),
                                )
                            }
                            onReset={() =>
                                applyPhotoEdits(
                                    files.map((file) => ({
                                        ...file,
                                        output_name: defaultStem(file.path),
                                    })),
                                )
                            }
                        />
                    </OutputTitle>
                </Paper>
                <EditorSettings>
                    <WorkerSelector
                        kind="photo"
                        workers={data?.media_workers}
                        value={workerId}
                        onChange={setWorkerId}
                    />
                    <SettingSwitch
                        title="Priority"
                        desc="Move this task to the front of the queue."
                        checked={priority}
                        onChange={setPriority}
                    />
                    <OutputPolicy settings={settings} onChange={setSettings} />
                    <RetrySetting settings={settings} onChange={setSettings} editor="photo" />
                    <PhotoSettings
                        args={{ crf, cpu_used }}
                        onChange={(args) => {
                            setArgs(args);
                            setSettings({ ...settings, ...args });
                        }}
                    />
                    {rotate && (
                        <ImageRotateDialog
                            images={files}
                            setImages={applyPhotoEdits}
                            onClose={() => setRotate(false)}
                        />
                    )}
                    <SettingItemFrame title="Rotate" desc="Rotate the image.">
                        <Button variant="contained" onClick={() => setRotate(true)}>
                            Open Rotate Dialog
                        </Button>
                    </SettingItemFrame>
                </EditorSettings>
            </EditorContent>
            <EditorActions
                editing={!!edit_task}
                busy={inserting}
                canSubmit={canSubmit}
                lock={lock}
                onCancel={cancel}
                onCommit={onCommit}
            >
                {edit_task && files.length === 0 && (
                    <Typography role="status" color="text.secondary">
                        Add at least one image to save.
                    </Typography>
                )}
            </EditorActions>
        </EditorDialog>
    );
}
