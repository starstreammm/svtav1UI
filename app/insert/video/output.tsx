import Dialog from "~/components/action_dialog";
import {
    Box,
    Typography,
    DialogTitle,
    DialogContent,
    TextField,
    DialogActions,
    Button,
    IconButton,
    Tooltip,
    Switch,
    Divider,
} from "@mui/material";
import UndoRoundedIcon from '@mui/icons-material/UndoRounded';
import AssignmentRoundedIcon from '@mui/icons-material/AssignmentRounded';
import DriveFileRenameOutlineRoundedIcon from '@mui/icons-material/DriveFileRenameOutlineRounded';

import {
    useState,
    useEffect,
    useRef,
    useImperativeHandle,
    type Dispatch,
    type SetStateAction,
    type ForwardedRef,
} from "react";

import type { TranscodeSettings } from "~/models/settings";
import type { VideoTaskInfo, VideoTranscodeArgs } from "~/models/task";
import type { VideoResponse, VideoInsertConfig } from "../models";
import { Rotate, Language } from "~/models/const";
import { EtaText, getEta } from "~/hooks/eta";
import { useFunctionHealth } from "~/hooks/health";
import useLocalStorage from "~/hooks/storage";
import { TaskInfoItemBase } from "~/components/task_info";
import { pushMsg } from "~/components/error_popout";
import PathSelector from "~/components/pathselector";
import { NobarOverflow } from "~/components/frame";
import { RotateSelector, OrgLangSelector, DestLangSelector } from "../../components/select";
import { BatchRenameDialog, ResetDefaultNameDialog } from "../rename";


function useOutputDirectory(storageKey: string, retryOutput?: string) {
    const directory = retryOutput?.slice(0, retryOutput.lastIndexOf("/") + 1);
    return useLocalStorage(directory === undefined ? storageKey : null, directory ?? "local", "local");
}

export function SingleOutput({ files, setFiles, settings, config, retryTask, ref }: {
    retryTask?: VideoTaskInfo;
    files: VideoResponse[];
    setFiles: Dispatch<SetStateAction<VideoResponse[]>>;
    settings: TranscodeSettings;
    config: VideoInsertConfig;
    ref: ForwardedRef<() => Record<string, string>>;
}) {
    const [output, setOutput] = useOutputDirectory("outputPath", retryTask?.output);
    const outputRefs = useRef<Record<string, OutputItemRef | null>>({});
    const [batchRename, setBatchRename] = useState(false);
    const [resetRename, setResetRename] = useState(false);


    useEffect(() => {
        let active = true;
        Promise.allSettled(files
            .map((task) => {
                if (task.eta === undefined)
                    return getEta({
                        input: [task.info],
                        output: "",
                        args: task.args,
                        settings,
                    });
                else
                    return Promise.resolve(task.eta);
            })
        ).then((results) => {
            let changed = false;

            const newFiles = files.map((file, index) => {
                if (results[index].status === "fulfilled"
                    &&
                    file.eta !== results[index].value
                ) {
                    changed = true;
                    return {
                        ...file,
                        eta: results[index].value,
                    };
                }
                else
                    return file;
            })

            if (active && changed)
                setFiles(current => current === files ? newFiles : current);
        });
        return () => { active = false; };
    }, [files]);


    useEffect(() => {
        let active = true;
        Promise.allSettled(files.map((task) => {
            return getEta({
                input: [task.info],
                output: "",
                args: task.args,
                settings,
            });
        })).then((results) => {
            if (!active) return;
            setFiles((prev) => prev.map((file, index) => {
                if (results[index]?.status === "fulfilled" && file.args === files[index].args && file.info === files[index].info) {
                    return {
                        ...file,
                        eta: results[index].value
                    };
                }
                else
                    return file;
            }))
        });
        return () => { active = false; };
    }, [settings]);


    useImperativeHandle(ref, () => () => {
        let result: Record<string, string> = {};
        for (const [input, ref] of Object.entries(outputRefs.current)) {
            if (ref) {
                const path = ref.get();
                result[input] = path;
            }
        }
        return result;
    });


    return (
        <Box sx={{ display: "flex", height: "100%", flexDirection: "column", gap: 3 }}>
            <OutputTitle path={output} setPath={setOutput} totalEta={files.reduce((acc, file) => acc + (file.eta ?? 0), 0)} />
            <Box sx={{ display: "flex", justifyContent: "end" }}>
                {resetRename &&
                    <ResetDefaultNameDialog
                        onClose={(reset) => {
                            setResetRename(false);
                            if (reset)
                                Object.entries(outputRefs.current)
                                    .forEach(([_, ref]) => ref?.reset());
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
                {batchRename &&
                    <BatchRenameDialog
                        onClose={() => setBatchRename(false)}
                        filesName={() => files
                            .map((file) => file.info.path)
                            .map((path) => {
                                const ref = outputRefs.current[path];
                                if (ref) {
                                    return [ref.getName(), ref.set];
                                }
                                else {
                                    pushMsg(`OutputItemRef for ${path} is not set.`, "error");
                                    throw new Error(`OutputItemRef for ${path} is not set.`);
                                }
                            })
                        }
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
            </Box>
            <NobarOverflow gap={1}>
                {files
                    .filter((task) => config.allow_av1 || task.info.codec !== "av1")
                    .map((file, index) =>
                        <OutputItem
                            key={file.info.path}
                            index={index}
                            file={file}
                            duration={file.info.duration}
                            setArgs={args => setFiles(prev => prev.map(item =>
                                item.info === file.info ? { info: item.info, args } : item
                            ))}
                            retryOutput={retryTask?.input.length === 1 && retryTask.input[0].path === file.info.path
                                ? retryTask.output
                                : undefined}
                            settings={settings}
                            output={output}
                            eta={file.eta ?? -1}
                            onlySubtitle={config.only_subtitle}
                            ref={(ref) => (outputRefs.current[file.info.path] = ref)}
                        />
                    )
                }
            </NobarOverflow>
        </Box>
    );
}



export function MultiOutput({ files, args, setArgs, settings, onlySubtitle, retryOutput, ref }: {
    retryOutput?: string;
    onlySubtitle: boolean;
    files: VideoResponse[];
    args: VideoTranscodeArgs;
    setArgs: (args: VideoTranscodeArgs) => void;
    settings: TranscodeSettings;
    ref: ForwardedRef<() => Record<string, string>>;
}) {
    const [output, setOutput] = useOutputDirectory("multi-outputPath", retryOutput);
    const [eta, setEta] = useState(-1);
    const outputRef = useRef<OutputItemRef>(null);

    useImperativeHandle(ref, () => () => {
        if (outputRef.current)
            return { path: outputRef.current.get() };
        else
            throw new Error("Output path is not set.");
    });

    useEffect(() => {
        getEta({
            input: files.map(f => f.info),
            output: "",
            args: args,
            settings,
        }).then((newEta) => setEta(newEta));
    }, [args, settings, files]);

    return (
        <Box sx={{ display: "flex", flexDirection: "column", gap: 3 }}>
            <OutputTitle path={output} setPath={setOutput} totalEta={eta} />
            <OutputItem
                index={-1}
                file={{ info: files[0].info, args: args }}
                duration={files.reduce((total, file) => total + file.info.duration, 0)}
                setArgs={setArgs}
                settings={settings}
                output={output}
                onlySubtitle={onlySubtitle}
                retryOutput={retryOutput}
                eta={eta}
                ref={outputRef}
            />
        </Box>
    );
}

function OutputTitle({ path, setPath, totalEta }: {
    path: string;
    setPath: (newPath: string) => void;
    totalEta: number;
}) {
    return (
        <>
            <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <Typography variant="h6" sx={{ fontWeight: "bold" }}>
                    Output Settings
                </Typography>
                <EtaText eta={totalEta} title="Total ETA: " />
            </Box>
            <PathSelector
                label="Output Path"
                value={path}
                onClose={setPath}
                type="dir"
                addDir
            />
            <Divider />
        </>
    );
}

interface OutputItemRef {
    set: (newName: any) => void;
    reset: () => void;
    get: () => string;
    getName: () => string;
}


function OutputItem({ index, file, duration, setArgs, settings, output, eta, onlySubtitle, retryOutput, ref }: {
    retryOutput?: string;
    index: number;
    file: VideoResponse;
    duration: number;
    setArgs: (args: VideoTranscodeArgs) => void;
    settings: TranscodeSettings;
    output: string;
    eta: number;
    onlySubtitle: boolean;
    ref: ForwardedRef<OutputItemRef>;
}) {
    const defaultName = file.info.path
        .slice(file.info.path.lastIndexOf("/") + 1)
        .replace(/\.[^/.]+$/, "");

    const [rename, setRename] = useState(false);
    const [edit, setEdit] = useState(false);
    const savedName = retryOutput?.slice(retryOutput.lastIndexOf("/") + 1);
    const extension = savedName === undefined ? ".mp4" : savedName.match(/\.[^./]+$/)?.[0] ?? "";
    const [name, setName] = useState(savedName?.slice(0, savedName.length - extension.length) ?? defaultName);
    const outputStem = `${output}${output && !output.endsWith("/") ? "/" : ""}${name}`;


    useImperativeHandle(ref, () => ({
        set: (newName) => {
            if (typeof newName === "function") {
                // value 是 (prev: string) => string
                const next = newName(name);
                setName(next);
            }
            else
                setName(newName);
        },
        reset: () => {
            setName(defaultName);
        },
        get: () => {
            return `${outputStem}${extension}`;
        },
        getName: () => {
            return name;
        },
    }));

    return (
        <Box sx={{
            display: "flex",
            flexDirection: "column",
            gap: 1,
        }}>
            <Box sx={{ display: "flex", alignItems: "center" }}>
                <Typography sx={{ fontWeight: "bold", color: "primary.main", mr: 3 }}>
                    File {index < 0 ? null : index + 1}
                </Typography>
                <EtaText eta={eta} title="ETA: " />
                <Tooltip title="Rename" sx={{ ml: "auto", mr: 1 }}>
                    <IconButton onClick={() => setRename(true)}>
                        <DriveFileRenameOutlineRoundedIcon />
                    </IconButton>
                </Tooltip>
                <Tooltip title="Edit Task">
                    <IconButton onClick={() => setEdit(true)}>
                        <AssignmentRoundedIcon />
                    </IconButton>
                </Tooltip>
                {rename &&
                    <OutputRenameDialog
                        defaultName={name}
                        onClose={(newName) => {
                            setRename(false);
                            if (newName !== null)
                                setName(newName);
                        }}
                    />
                }
                {edit &&
                    <OutputEditDialog
                        defaultArgs={file.args}
                        duration={duration}
                        onClose={(newArgs) => {
                            setEdit(false);
                            if (newArgs !== null)
                                setArgs(newArgs);
                        }}
                    />
                }
            </Box>
            {!onlySubtitle &&
                <TaskInfoItemBase content={[
                    ["Output Path", `${outputStem}${extension}`],
                    ["Video Bitrate", `${(Math.min(file.args.video_br / 1000 / 1000, settings.max_bitrate_mb)).toFixed(2)} Mbps`],
                    ["Audio Bitrate", `${(file.args.audio_br / 1000).toFixed(2)} kbps`],
                    ["Pixel Format", file.args.pix_fmt],
                    ["SAR Fix", file.args.sar_fix === "" ? "N/A" : file.args.sar_fix],
                    ["Zscale", file.args.zscale],
                    ["Rotate", typeof file.args.rotate === "number" ? Rotate[file.args.rotate] : "N/A"],
                ]} />
            }
            <TaskInfoItemBase content={[
                ["Trim Start", `${file.args.trim_start} sec`],
                ["Trim End", `${file.args.trim_end} sec`],
                ["Subtitle", file.args.subtitle ? Language[file.args.subtitle] : "None"],
            ]} />
            {file.args.subtitle &&
                <TaskInfoItemBase content={[
                    ["Subtitle Path", `${outputStem}.${file.args.subtitle}.srt`],
                    ["Translate", file.args.tran ? Language[file.args.tran] : "None"],
                ]} />
            }
            {file.args.tran &&
                <TaskInfoItemBase content={[
                    ["Translate Path", `${outputStem}.${file.args.tran}.srt`],
                    ["Translate Immediately", file.args.tran_inmediate ? "On" : "Off"],
                ]} />
            }
        </Box >
    );
}



function OutputRenameDialog({
    defaultName,
    onClose,
}: {
    defaultName: string;
    onClose: (newName: string | null) => void;
}) {
    const [name, setName] = useState(defaultName);

    return (
        <Dialog
            fullWidth
            open
            onClose={() => onClose(null)}
        >
            <DialogTitle>
                <Typography variant="h6" sx={{ fontWeight: "bold" }}>
                    Rename
                </Typography>
            </DialogTitle>
            <DialogContent>
                <TextField
                    label="File Name"
                    value={name}
                    variant="outlined"
                    sx={{ mt: 1, width: "100%" }}
                    onChange={(e) => setName(e.target.value)}
                />
            </DialogContent>
            <DialogActions sx={{ pb: 3, pr: 3, gap: 1 }}>
                <Button onClick={() => onClose(null)} variant="outlined" color="error">
                    Cancel
                </Button>
                <Button
                    variant="contained"
                    data-dialog-confirm onClick={() => onClose(name)}
                    disabled={name === ""}
                >
                    Rename
                </Button>
            </DialogActions>
        </Dialog>
    );
}

function ItemFrame({ title, desc = "", children }: { title: string, desc?: string, children: React.ReactNode }) {
    return (
        <Box sx={{
            display: "flex",
            alignItems: "center",
            gap: 3,
        }}>
            <Tooltip title={desc}>
                <Typography variant="body1">
                    {title}
                </Typography>
            </Tooltip>
            {children}
        </Box>
    );
}

function OutputEditDialog({ defaultArgs, duration, onClose }: {
    defaultArgs: VideoTranscodeArgs;
    duration: number;
    onClose: (newArgs: VideoTranscodeArgs | null) => void;
}) {
    const [args, setArgs] = useState<VideoTranscodeArgs>(defaultArgs);
    const health = useFunctionHealth();
    const subtitleLock = health.ffmpeg ?? health.translator;
    const [trimStart, setTrimStart] = useState(String(defaultArgs.trim_start));
    const [trimEnd, setTrimEnd] = useState(String(defaultArgs.trim_end));
    const trimStartSeconds = Number(trimStart);
    const trimEndSeconds = Number(trimEnd);
    const invalidTrimStart =
        trimStart.trim() === "" ||
        !Number.isSafeInteger(trimStartSeconds) ||
        trimStartSeconds < 0;
    const invalidTrimEnd =
        trimEnd.trim() === "" ||
        !Number.isSafeInteger(trimEndSeconds) ||
        trimEndSeconds < 0;
    const invalidDuration =
        !invalidTrimStart &&
        !invalidTrimEnd &&
        trimStartSeconds + trimEndSeconds >= duration;
    const invalidEncoding = !args.pix_fmt.trim() || !args.zscale.trim() ||
        !Number.isSafeInteger(args.video_br) || args.video_br < 0 ||
        !Number.isSafeInteger(args.audio_br) || args.audio_br < 0;


    return (

        <Dialog
            fullWidth
            open
            onClose={() => onClose(null)}
        >
            <DialogTitle>
                <Typography variant="h6" sx={{ fontWeight: "bold" }}>
                    Edit Task
                </Typography>
            </DialogTitle>
            <DialogContent>
                <Box sx={{
                    display: "flex",
                    flexDirection: "column",
                    gap: 3,
                    p: 3,
                }}>
                    <ItemFrame title="Rotate" desc="Rotate the video.">
                        <RotateSelector
                            value={args.rotate}
                            onChange={(value) => setArgs((prev) => ({ ...prev, rotate: value }))}
                        />
                    </ItemFrame>
                    <ItemFrame title="Trim" desc="Seconds to remove from the start and end of the input video.">
                        <Box sx={{ display: "flex", alignItems: "flex-start", gap: 2, flex: 1, minWidth: 0 }}>
                            <TextField
                                label="Start (seconds)"
                                type="number"
                                size="small"
                                fullWidth
                                value={trimStart}
                                onChange={(event) => setTrimStart(event.target.value)}
                                slotProps={{ htmlInput: { min: 0, step: 1 } }}
                                error={invalidTrimStart || invalidDuration}
                                helperText={invalidTrimStart ? "Enter a nonnegative whole number." : undefined}
                            />
                            <TextField
                                label="End (seconds)"
                                type="number"
                                size="small"
                                fullWidth
                                value={trimEnd}
                                onChange={(event) => setTrimEnd(event.target.value)}
                                slotProps={{ htmlInput: { min: 0, step: 1 } }}
                                error={invalidTrimEnd || invalidDuration}
                                helperText={invalidTrimEnd
                                    ? "Enter a nonnegative whole number."
                                    : invalidDuration
                                        ? "Trimming must leave a positive output duration."
                                        : undefined}
                            />
                        </Box>
                    </ItemFrame>
                    <ItemFrame title="Subtitle" desc={subtitleLock ?? "Whether to generate subtitle file."}>
                        <OrgLangSelector
                            clearOnly={subtitleLock !== null}
                            value={args.subtitle}
                            onChange={(value) => setArgs(prev => ({
                                ...prev,
                                subtitle: value,
                                tran: value ? prev.tran : null,
                                tran_inmediate: value ? prev.tran_inmediate : false,
                            }))}
                        />
                    </ItemFrame>
                    <ItemFrame title="Translate Subtitle" desc="Translate the generated subtitle to another language.">
                        <DestLangSelector
                            clearOnly={subtitleLock !== null}
                            org={args.subtitle}
                            value={args.tran}
                            onChange={(value) => setArgs((prev) => ({ ...prev, tran: value }))}
                        />
                    </ItemFrame>
                    <ItemFrame title="Translate Immediately" desc="Translate the subtitles immediately after the transcoding. This may increase the processing time.">
                        <Switch
                            disabled={subtitleLock !== null}
                            checked={args.tran_inmediate ?? false}
                            onChange={(e) => setArgs((prev) => ({ ...prev, tran_inmediate: e.target.checked }))}
                        />
                    </ItemFrame>
                    <Divider />
                    <Box sx={{ display: "flex", gap: 2 }}>
                        {(["video_br", "audio_br"] as const).map(key => (
                            <TextField
                                key={key}
                                label={key === "video_br" ? "Video bitrate (bps)" : "Audio bitrate (bps)"}
                                type="number"
                                size="small"
                                fullWidth
                                value={Number.isNaN(args[key]) ? "" : args[key]}
                                slotProps={{ htmlInput: { min: 0, step: 1 } }}
                                error={!Number.isSafeInteger(args[key]) || args[key] < 0}
                                onChange={event => setArgs({ ...args, [key]: Number(event.target.value || NaN) })}
                            />
                        ))}
                    </Box>
                    <TextField
                        label="Pixel Format"
                        size="small"
                        value={args.pix_fmt}
                        error={!args.pix_fmt.trim()}
                        onChange={event => setArgs({ ...args, pix_fmt: event.target.value })}
                    />
                    <TextField
                        label="SAR Fix"
                        size="small"
                        value={args.sar_fix}
                        onChange={event => setArgs({ ...args, sar_fix: event.target.value })}
                    />
                    <TextField
                        label="Zscale"
                        size="small"
                        multiline
                        value={args.zscale}
                        error={!args.zscale.trim()}
                        onChange={event => setArgs({ ...args, zscale: event.target.value })}
                    />
                </Box>
            </DialogContent>
            <DialogActions sx={{ pb: 3, pr: 3, gap: 1 }}>
                <Button onClick={() => onClose(null)} variant="outlined" color="error">
                    Cancel
                </Button>
                <Button
                    variant="contained"
                    data-dialog-confirm onClick={() => onClose({
                        ...args,
                        trim_start: trimStartSeconds,
                        trim_end: trimEndSeconds,
                    })}
                    disabled={invalidTrimStart || invalidTrimEnd || invalidDuration || invalidEncoding}
                >
                    Edit
                </Button>
            </DialogActions>
        </Dialog>
    );

}
