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
import TuneRoundedIcon from "@mui/icons-material/TuneRounded";
import EditRoundedIcon from "@mui/icons-material/EditRounded";

import { useState, useImperativeHandle, type ForwardedRef } from "react";

import type { VideoTranscodeArgs } from "~/models/task";
import type { VideoResponse } from "../models";
import { Rotate, Language } from "~/models/const";
import { useFunctionHealth } from "~/hooks/health";
import { SettingItemFrame, SettingSwitch } from "~/components/settings/frame";
import { RotateSelector, LanguageSelector } from "~/components/select";
import { defaultStem } from "../rename";
import { formatTimestamp, videoRates } from "../media";

export interface OutputItemRef {
    name: string;
    setName: (name: string) => void;
    reset: () => void;
    get: () => string;
}

export function OutputItem({
    file,
    duration,
    setArgs,
    maxBitrate,
    output,
    onlySubtitle,
    retryOutput,
    ref,
}: {
    retryOutput?: string;
    file: VideoResponse;
    duration: number;
    setArgs: (args: VideoTranscodeArgs) => void;
    maxBitrate: number;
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
    const [customName, setName] = useState<string>();
    const name = customName ?? initialStem;
    const outputStem = `${output}${output && !output.endsWith("/") ? "/" : ""}${name}`;
    const subtitleFolder = initialOutput.slice(0, initialOutput.lastIndexOf("/") + 1);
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

    const { args } = file;
    const rates = videoRates(args, maxBitrate);
    const range =
        args.trim_start === 0 && args.trim_end === 0
            ? "Full duration"
            : `${formatTimestamp(args.trim_start)} – ${formatTimestamp(duration - args.trim_end)}`;
    const subtitles = args.subtitle
        ? Language[args.subtitle] + (args.tran ? ` → ${Language[args.tran]}` : "")
        : "No subtitles";

    return (
        <>
            <Box sx={{ flex: 1, minWidth: 0 }}>
                {onlySubtitle ? (
                    <Typography noWrap title={subtitleFolder + subtitleName} sx={{ fontWeight: 600 }}>
                        {subtitleName}
                    </Typography>
                ) : editingName ? (
                    <TextField
                        autoFocus
                        variant="standard"
                        defaultValue={name}
                        fullWidth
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
                                onKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => {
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
                        title={outputStem + extension}
                        onClick={() => setEditingName(true)}
                        sx={{
                            minWidth: 0,
                            cursor: "text",
                            maxWidth: "100%",
                            gap: 1.5,
                            "&:hover": { textDecoration: "underline" },
                        }}
                    >
                        <Typography component="span" noWrap sx={{ fontWeight: 600 }}>
                            {name}
                            {extension}
                        </Typography>
                        <EditRoundedIcon sx={{ fontSize: 15, color: "text.secondary" }} />
                    </ButtonBase>
                )}
                {!onlySubtitle && (
                    <Typography variant="body2" color="text.secondary" className="numeric">
                        Video {rates.video} · Audio {rates.audio}
                    </Typography>
                )}
                <Typography variant="body2" color="text.secondary">
                    {!onlySubtitle && args.rotate !== null && `${Rotate[args.rotate]} · `}
                    <span className="numeric">{range}</span> · {subtitles}
                </Typography>
            </Box>
            <Tooltip title="Edit task">
                <IconButton aria-label={`Edit task: ${initialStem}`} onClick={() => setEdit(true)}>
                    <TuneRoundedIcon />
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
        </>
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
                    Edit task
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
                        title="Time range"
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
                        title="Translate subtitle"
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
                                label="Pixel format"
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
                                label="SAR fix"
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
