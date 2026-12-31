import Dialog from "~/components/action_dialog";
import {
    Box,
    Typography,
    DialogTitle,
    DialogContent,
    TextField,
    DialogActions,
    Button,
    ButtonBase,
    Collapse,
    IconButton,
    ListItemButton,
    Tooltip,
    Divider,
} from "@mui/material";
import ExpandLessRoundedIcon from "@mui/icons-material/ExpandLessRounded";
import ExpandMoreRoundedIcon from "@mui/icons-material/ExpandMoreRounded";
import AssignmentRoundedIcon from "@mui/icons-material/AssignmentRounded";

import {
    useState,
    useRef,
    useImperativeHandle,
    type Dispatch,
    type SetStateAction,
    type ForwardedRef,
} from "react";

import type { TranscodeSettings } from "~/models/settings";
import type { VideoTaskInfo, VideoTranscodeArgs } from "~/models/task";
import type { VideoResponse } from "../models";
import { Rotate, Language } from "~/models/const";
import { useFunctionHealth } from "~/hooks/health";
import { TaskInfoItemBase } from "~/components/task_info";
import { SettingItemFrame, SettingSwitch } from "~/components/settings/frame";
import { NobarOverflow } from "~/components/frame";
import { RotateSelector, LanguageSelector } from "~/components/select";
import { defaultStem, RenameActions } from "../rename";
import OutputTitle, { type OutputDirectory } from "../output_title";

export function SingleOutput({
    directory,
    files,
    setFiles,
    settings,
    onlySubtitle,
    retryTask,
    ref,
}: {
    retryTask?: VideoTaskInfo;
    files: VideoResponse[];
    setFiles: Dispatch<SetStateAction<VideoResponse[]>>;
    settings: TranscodeSettings;
    onlySubtitle: boolean;
    directory: OutputDirectory;
    ref: ForwardedRef<() => Record<string, string>>;
}) {
    const outputRefs = useRef<Record<string, OutputItemRef | null>>({});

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
        <Box
            sx={{
                display: "flex",
                height: "100%",
                flexDirection: "column",
                gap: 1,
            }}
        >
            <OutputTitle directory={onlySubtitle ? null : directory} divider>
                <RenameActions
                    getNames={() =>
                        files.map(({ info }) => {
                            const item = outputRefs.current[info.path];
                            if (!item)
                                throw new Error(
                                    `Output for ${info.path} is not ready.`,
                                );
                            return item.name;
                        })
                    }
                    onRename={(names) =>
                        names.forEach((name, index) => {
                            outputRefs.current[files[index].info.path]?.setName(
                                name,
                            );
                        })
                    }
                    onReset={() =>
                        Object.values(outputRefs.current).forEach((item) =>
                            item?.reset(),
                        )
                    }
                />
            </OutputTitle>
            <NobarOverflow gap={1}>
                {files.map((file, index) => (
                    <OutputItem
                        key={file.info.path}
                        index={index}
                        file={file}
                        duration={file.info.duration}
                        setArgs={(args) =>
                            setFiles((prev) =>
                                prev.map((item) =>
                                    item.info === file.info
                                        ? { info: item.info, args }
                                        : item,
                                ),
                            )
                        }
                        retryOutput={
                            retryTask?.input.length === 1 &&
                            retryTask.input[0].path === file.info.path
                                ? retryTask.output
                                : undefined
                        }
                        settings={settings}
                        output={directory.value}
                        onlySubtitle={onlySubtitle}
                        ref={(ref) => {
                            outputRefs.current[file.info.path] = ref;
                        }}
                    />
                ))}
            </NobarOverflow>
        </Box>
    );
}

export function MultiOutput({
    directory,
    files,
    args,
    setArgs,
    settings,
    onlySubtitle,
    retryOutput,
    ref,
}: {
    retryOutput?: string;
    onlySubtitle: boolean;
    files: VideoResponse[];
    args: VideoTranscodeArgs;
    setArgs: (args: VideoTranscodeArgs) => void;
    settings: TranscodeSettings;
    directory: OutputDirectory;
    ref: ForwardedRef<() => Record<string, string>>;
}) {
    const outputRef = useRef<OutputItemRef>(null);

    useImperativeHandle(ref, () => () => {
        if (outputRef.current) return { path: outputRef.current.get() };
        else throw new Error("Output path is not set.");
    });

    return (
        <Box sx={{ display: "flex", flexDirection: "column", gap: 1 }}>
            <OutputTitle directory={onlySubtitle ? null : directory} divider />
            <OutputItem
                index={0}
                file={{ info: files[0].info, args: args }}
                duration={files.reduce(
                    (total, file) => total + file.info.duration,
                    0,
                )}
                setArgs={setArgs}
                settings={settings}
                output={directory.value}
                onlySubtitle={onlySubtitle}
                retryOutput={retryOutput}
                ref={outputRef}
            />
        </Box>
    );
}

interface OutputItemRef {
    name: string;
    setName: (name: string) => void;
    reset: () => void;
    get: () => string;
}

function formatTimestamp(seconds: number) {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor(seconds / 60) % 60;
    return [hours, minutes, Math.floor(seconds) % 60]
        .map((part) => String(part).padStart(2, "0"))
        .join(":");
}

function OutputItem({
    index,
    file,
    duration,
    setArgs,
    settings,
    output,
    onlySubtitle,
    retryOutput,
    ref,
}: {
    retryOutput?: string;
    index: number;
    file: VideoResponse;
    duration: number;
    setArgs: (args: VideoTranscodeArgs) => void;
    settings: TranscodeSettings;
    output: string;
    onlySubtitle: boolean;
    ref: ForwardedRef<OutputItemRef>;
}) {
    const defaultName = defaultStem(file.info.path);
    const [editingName, setEditingName] = useState(false);
    const [edit, setEdit] = useState(false);
    const extension = retryOutput?.match(/\.mp4$/i)?.[0] ?? ".mp4";
    const initialOutput = retryOutput ?? file.info.path;
    const initialStem = defaultStem(initialOutput);
    const [name, setName] = useState(initialStem);
    const outputStem = `${output}${output && !output.endsWith("/") ? "/" : ""}${name}`;
    const subtitleFolder = initialOutput.slice(
        0,
        initialOutput.lastIndexOf("/") + 1,
    );
    const subtitleName = file.args.subtitle
        ? `${initialStem}.${file.args.subtitle}.srt`
        : `${initialStem}.srt`;

    useImperativeHandle(ref, () => ({
        name,
        setName,
        reset: () => setName(defaultName),
        // The manager replaces the base path's extension with .<language>.srt.
        get: () => (onlySubtitle ? initialOutput : `${outputStem}${extension}`),
    }));

    return (
        <Box
            sx={{
                display: "flex",
                flexDirection: "column",
                gap: 1,
            }}
        >
            {index > 0 && <Divider sx={{ mt: 1 }} />}
            <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                <Typography
                    sx={{
                        fontWeight: "bold",
                        color: "primary.main",
                        whiteSpace: "nowrap",
                        fontVariantNumeric: "tabular-nums",
                    }}
                >
                    File {String(index + 1).padStart(3, "0")}
                </Typography>
                {onlySubtitle ? (
                    <Typography
                        noWrap
                        title={subtitleFolder + subtitleName}
                        sx={{ fontWeight: 600 }}
                    >
                        {subtitleName}
                    </Typography>
                ) : editingName ? (
                    <TextField
                        autoFocus
                        variant="standard"
                        defaultValue={name}
                        sx={{ flex: 1, minWidth: 0 }}
                        onFocus={(event) => event.target.select()}
                        onBlur={(event) => {
                            const stem = event.target.value
                                .trim()
                                .replace(/\.mp4$/i, "")
                                .trim();
                            if (stem) setName(stem);
                            setEditingName(false);
                        }}
                        slotProps={{
                            htmlInput: {
                                "aria-label": "Output name",
                                onKeyDown: (
                                    event: React.KeyboardEvent<HTMLInputElement>,
                                ) => {
                                    if (event.nativeEvent.isComposing) return;
                                    if (event.key === "Enter") {
                                        event.preventDefault();
                                        event.currentTarget.blur();
                                    } else if (event.key === "Escape") {
                                        event.stopPropagation();
                                        setEditingName(false);
                                    }
                                },
                            },
                        }}
                    />
                ) : (
                    <ButtonBase
                        aria-label={`Edit output name: ${name}`}
                        title={name}
                        onClick={() => setEditingName(true)}
                        sx={{
                            minWidth: 0,
                            cursor: "text",
                            "&.Mui-focusVisible": {
                                outline: "2px solid",
                                outlineColor: "primary.main",
                            },
                        }}
                    >
                        <Typography
                            component="span"
                            noWrap
                            sx={{ fontWeight: 600 }}
                        >
                            {name}
                        </Typography>
                    </ButtonBase>
                )}
                <Tooltip title="Edit Task">
                    <IconButton
                        sx={{ ml: "auto" }}
                        onClick={() => setEdit(true)}
                    >
                        <AssignmentRoundedIcon />
                    </IconButton>
                </Tooltip>
                {edit && (
                    <OutputEditDialog
                        defaultArgs={file.args}
                        duration={duration}
                        onClose={(newArgs) => {
                            setEdit(false);
                            if (newArgs !== null) setArgs(newArgs);
                        }}
                    />
                )}
            </Box>
            {!onlySubtitle && (
                <>
                    <TaskInfoItemBase
                        content={[
                            [
                                "Bitrate",
                                `Video ${Math.min(file.args.video_br / 1_000_000, settings.max_bitrate_mb).toFixed(2)} Mbps · Audio ${(file.args.audio_br / 1000).toFixed(2)} kbps`,
                            ],
                            [
                                "Rotate",
                                typeof file.args.rotate === "number"
                                    ? Rotate[file.args.rotate]
                                    : "N/A",
                            ],
                        ]}
                    />
                    <div title="High dynamic range">
                        <TaskInfoItemBase
                            content={[
                                [
                                    "HDR",
                                    ["yuv420", "yuv420p"].includes(
                                        file.args.pix_fmt,
                                    )
                                        ? "False"
                                        : "True",
                                ],
                            ]}
                        />
                    </div>
                </>
            )}
            <TaskInfoItemBase
                content={[
                    [
                        "Time Range",
                        file.args.trim_start === 0 && file.args.trim_end === 0
                            ? "Full"
                            : `${formatTimestamp(file.args.trim_start)} - ${formatTimestamp(duration - file.args.trim_end)}`,
                    ],
                    [
                        "Subtitle",
                        file.args.subtitle
                            ? Language[file.args.subtitle]
                            : "None",
                    ],
                ]}
            />
            {file.args.subtitle && (
                <TaskInfoItemBase
                    content={[
                        [
                            "Translate",
                            file.args.tran ? Language[file.args.tran] : "None",
                        ],
                    ]}
                />
            )}
        </Box>
    );
}

function OutputEditDialog({
    defaultArgs,
    duration,
    onClose,
}: {
    defaultArgs: VideoTranscodeArgs;
    duration: number;
    onClose: (newArgs: VideoTranscodeArgs | null) => void;
}) {
    const [args, setArgs] = useState<VideoTranscodeArgs>(defaultArgs);
    const [advanced, setAdvanced] = useState(false);
    const health = useFunctionHealth();
    const subtitleLock = health.whisper;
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
    const invalidEncoding =
        !args.pix_fmt.trim() ||
        !args.zscale.trim() ||
        !Number.isSafeInteger(args.video_br) ||
        args.video_br < 0 ||
        !Number.isSafeInteger(args.audio_br) ||
        args.audio_br < 0;

    return (
        <Dialog fullWidth open onClose={() => onClose(null)}>
            <DialogTitle>
                <Typography variant="h6" sx={{ fontWeight: "bold" }}>
                    Edit Task
                </Typography>
            </DialogTitle>
            <DialogContent>
                <Box
                    sx={{
                        display: "flex",
                        flexDirection: "column",
                        gap: 3,
                        p: 3,
                    }}
                >
                    <SettingItemFrame layout="compact" title="Rotate" desc="Rotate the video.">
                        <RotateSelector
                            value={args.rotate}
                            onChange={(value) =>
                                setArgs((prev) => ({ ...prev, rotate: value }))
                            }
                        />
                    </SettingItemFrame>
                    <SettingItemFrame
                        layout="compact"
                        title="Time Range"
                        desc="Seconds to remove from the start and end of the input video."
                    >
                        <Box
                            sx={{
                                display: "flex",
                                alignItems: "flex-start",
                                gap: 2,
                                width: 320,
                                minWidth: 0,
                            }}
                        >
                            <TextField
                                label="Start (seconds)"
                                type="number"
                                size="small"
                                fullWidth
                                value={trimStart}
                                onChange={(event) =>
                                    setTrimStart(event.target.value)
                                }
                                slotProps={{ htmlInput: { min: 0, step: 1 } }}
                                error={invalidTrimStart || invalidDuration}
                                helperText={
                                    invalidTrimStart
                                        ? "Enter a nonnegative whole number."
                                        : undefined
                                }
                            />
                            <TextField
                                label="End (seconds)"
                                type="number"
                                size="small"
                                fullWidth
                                value={trimEnd}
                                onChange={(event) =>
                                    setTrimEnd(event.target.value)
                                }
                                slotProps={{ htmlInput: { min: 0, step: 1 } }}
                                error={invalidTrimEnd || invalidDuration}
                                helperText={
                                    invalidTrimEnd
                                        ? "Enter a nonnegative whole number."
                                        : invalidDuration
                                          ? "Trimming must leave a positive output duration."
                                          : undefined
                                }
                            />
                        </Box>
                    </SettingItemFrame>
                    <SettingItemFrame
                        layout="compact"
                        title="Subtitle"
                        desc={
                            subtitleLock ?? "Whether to generate subtitle file."
                        }
                    >
                        <LanguageSelector
                            kind="source"
                            clearOnly={subtitleLock !== null}
                            value={args.subtitle}
                            onChange={(value) =>
                                setArgs((prev) => ({
                                    ...prev,
                                    subtitle: value,
                                    tran: value ? prev.tran : null,
                                    tran_inmediate: value
                                        ? prev.tran_inmediate
                                        : false,
                                }))
                            }
                        />
                    </SettingItemFrame>
                    <SettingItemFrame
                        layout="compact"
                        title="Translate Subtitle"
                        desc="Translate the generated subtitle to another language."
                    >
                        <LanguageSelector
                            kind="destination"
                            clearOnly={health.auto_translator !== null}
                            org={args.subtitle}
                            value={args.tran}
                            onChange={(value) =>
                                setArgs((prev) => ({ ...prev, tran: value }))
                            }
                        />
                    </SettingItemFrame>
                    <SettingSwitch
                        layout="compact"
                        title="Prioritize translation"
                        desc="Move translation to the front of its queue once Whisper publishes the subtitles."
                        disabled={subtitleLock !== null}
                        checked={args.tran_inmediate}
                        onChange={(tran_inmediate) =>
                            setArgs((prev) => ({ ...prev, tran_inmediate }))
                        }
                    />
                    <Divider />
                    <ListItemButton
                        aria-expanded={advanced}
                        onClick={() => setAdvanced((open) => !open)}
                        sx={{
                            justifyContent: "space-between",
                            color: invalidEncoding
                                ? "error.main"
                                : "text.primary",
                        }}
                    >
                        <Typography component="span" sx={{ fontWeight: 600 }}>
                            Advanced
                        </Typography>
                        {advanced ? (
                            <ExpandLessRoundedIcon />
                        ) : (
                            <ExpandMoreRoundedIcon />
                        )}
                    </ListItemButton>
                    <Collapse in={advanced} unmountOnExit>
                        <Box
                            sx={{
                                display: "flex",
                                flexDirection: "column",
                                gap: 3,
                                pt: 1,
                            }}
                        >
                            <Box sx={{ display: "flex", gap: 2 }}>
                                {(["video_br", "audio_br"] as const).map(
                                    (key) => (
                                        <TextField
                                            key={key}
                                            label={
                                                key === "video_br"
                                                    ? "Video bitrate (bps)"
                                                    : "Audio bitrate (bps)"
                                            }
                                            type="number"
                                            size="small"
                                            fullWidth
                                            value={
                                                Number.isNaN(args[key])
                                                    ? ""
                                                    : args[key]
                                            }
                                            slotProps={{
                                                htmlInput: { min: 0, step: 1 },
                                            }}
                                            error={
                                                !Number.isSafeInteger(
                                                    args[key],
                                                ) || args[key] < 0
                                            }
                                            onChange={(event) =>
                                                setArgs({
                                                    ...args,
                                                    [key]: Number(
                                                        event.target.value ||
                                                            NaN,
                                                    ),
                                                })
                                            }
                                        />
                                    ),
                                )}
                            </Box>
                            <TextField
                                label="Pixel Format"
                                size="small"
                                value={args.pix_fmt}
                                error={!args.pix_fmt.trim()}
                                onChange={(event) =>
                                    setArgs({
                                        ...args,
                                        pix_fmt: event.target.value,
                                    })
                                }
                            />
                            <TextField
                                label="SAR Fix"
                                size="small"
                                value={args.sar_fix}
                                onChange={(event) =>
                                    setArgs({
                                        ...args,
                                        sar_fix: event.target.value,
                                    })
                                }
                            />
                            <TextField
                                label="Zscale"
                                size="small"
                                multiline
                                value={args.zscale}
                                error={!args.zscale.trim()}
                                onChange={(event) =>
                                    setArgs({
                                        ...args,
                                        zscale: event.target.value,
                                    })
                                }
                            />
                        </Box>
                    </Collapse>
                </Box>
            </DialogContent>
            <DialogActions sx={{ pb: 3, pr: 3, gap: 1 }}>
                <Button
                    onClick={() => onClose(null)}
                    variant="outlined"
                    color="error"
                >
                    Cancel
                </Button>
                <Button
                    variant="contained"
                    data-dialog-confirm
                    onClick={() =>
                        onClose({
                            ...args,
                            trim_start: trimStartSeconds,
                            trim_end: trimEndSeconds,
                        })
                    }
                    disabled={
                        invalidTrimStart ||
                        invalidTrimEnd ||
                        invalidDuration ||
                        invalidEncoding
                    }
                >
                    Edit
                </Button>
            </DialogActions>
        </Dialog>
    );
}
