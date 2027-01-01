import {
    Box,
    Paper,
    Typography,
    Button,
    Switch,
    Collapse,
    ListItem,
    ButtonBase,
    ListItemIcon,
    ListItemText,
    CircularProgress,
    Tooltip,
    IconButton,
} from "@mui/material";
import CancelRoundedIcon from "@mui/icons-material/CancelRounded";
import ClearAllRoundedIcon from "@mui/icons-material/ClearAllRounded";
import AddRoundedIcon from "@mui/icons-material/AddRounded";
import DragIndicatorRoundedIcon from "@mui/icons-material/DragIndicatorRounded";
import AddPhotoAlternateRoundedIcon from "@mui/icons-material/AddPhotoAlternateRounded";
import VideoFileRoundedIcon from "@mui/icons-material/VideoFileRounded";
import ExpandLessRoundedIcon from "@mui/icons-material/ExpandLessRounded";
import ExpandMoreRoundedIcon from "@mui/icons-material/ExpandMoreRounded";
import RemoveCircleRoundedIcon from "@mui/icons-material/RemoveCircleRounded";
import WarningAmberRoundedIcon from "@mui/icons-material/WarningAmberRounded";

import { useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { DragDropProvider } from "@dnd-kit/react";
import { isSortable, useSortable } from "@dnd-kit/react/sortable";
import { arrayMove } from "@dnd-kit/helpers";

import type { ImageInfo, VideoTranscodeArgs } from "~/models/task";
import { type LanguageKey, Language, Rotate } from "~/models/const";
import type { LLMResponse, VideoResponse, VideoInsertConfig } from "./models";
import PathDialog from "~/components/path_dialog";
import { NobarOverflow } from "~/components/frame";
import TaskArrow from "~/components/task_arrow";
import { CountTitle, FileIndex, formatBytes } from "~/components/task_info";
import FileDetails, { type FileDetailsProps } from "./file_details";
import { IslandHeader } from "./editor_layout";
import { isAvif } from "./file_paths";
import { dynamicRange, formatTimestamp } from "./media";
import "~/components/task_dialog.css";
import "./file_selector.css";

type FileSelectorProps = {
    locked?: boolean;
    duplicatePath?: string;
    onInsert: (path: string | string[]) => Promise<void>;
    onAddNewCancel?: () => void;
    onAddingChange?: (adding: boolean) => void;
} & (
    | {
          type: "image";
          requiredPaths: ReadonlySet<string>;
          showAvif: boolean;
          setShowAvif: (show: boolean) => void;
          files: ImageInfo[];
          visibleImages: ImageInfo[];
          setFiles: Dispatch<SetStateAction<ImageInfo[]>>;
      }
    | {
          type: "video";
          disable_remove: number;
          config: VideoInsertConfig;
          setConfig: Dispatch<SetStateAction<VideoInsertConfig>>;
          files: VideoResponse[];
          visibleVideos: VideoResponse[];
          mergedArgs: VideoTranscodeArgs | null;
          mergedDuration?: number;
          maxBitrate: number;
          renderOutput: (file: VideoResponse) => ReactNode;
          setFiles: Dispatch<SetStateAction<VideoResponse[]>>;
      }
    | {
          type: "llm";
          disable_remove: number;
          files: LLMResponse[];
          setFiles: Dispatch<SetStateAction<LLMResponse[]>>;
      }
);

export default function FileSelector(props: FileSelectorProps) {
    const [extend, setExtend] = useState<string | null>(null);
    const [picker, setPicker] = useState<"closed" | "open" | "adding">("closed");
    const locked = !!props.locked;
    const media = props.type !== "llm";
    const count =
        props.type === "video"
            ? props.visibleVideos.length
            : props.type === "image"
              ? props.visibleImages.length
              : props.files.length;
    const openPicker = () => {
        setExtend(null);
        setPicker("open");
    };
    const header = (
        <FileSelectorTitle {...props} count={count} onAdd={picker === "adding" ? undefined : openPicker} />
    );

    const content = (
        <>
            {media ? <Paper className="island files-toolbar">{header}</Paper> : header}
            {props.duplicatePath !== undefined && (
                <Typography color="error" variant="body2" role="alert" sx={{ overflowWrap: "anywhere" }}>
                    Duplicate input path: {props.duplicatePath}. Include each file only once.
                </Typography>
            )}
            <NobarOverflow gap={media ? 1.5 : 0}>
                {media && !locked && count === 0 && picker !== "adding" && (
                    <ButtonBase className="files-empty" onClick={openPicker}>
                        {props.type === "image" ? <AddPhotoAlternateRoundedIcon /> : <VideoFileRoundedIcon />}
                        {props.files.length
                            ? `All files are hidden. Enable Show ${props.type === "image" ? "AVIF" : "AV1"} or add more files.`
                            : `Add ${props.type === "image" ? "photos" : "videos"} or a folder`}
                    </ButtonBase>
                )}
                <DragDropProvider
                    onDragEnd={(event) => {
                        const { source, target } = event.operation;
                        if (
                            event.canceled ||
                            !target ||
                            !isSortable(source) ||
                            source.initialIndex === source.index
                        )
                            return;
                        // Sortable indices exclude hidden AV1 and AVIF inputs.
                        function fileIndex(index: number) {
                            if (props.type === "video")
                                return props.files.indexOf(props.visibleVideos[index]);
                            if (props.type === "image")
                                return props.files.indexOf(props.visibleImages[index]);
                            return index;
                        }
                        const from = fileIndex(source.initialIndex);
                        const to = fileIndex(source.index);
                        props.setFiles(<T,>(files: T[]) => arrayMove(files, from, to));
                    }}
                >
                    {props.type === "video" &&
                        props.visibleVideos.map((task, index) => (
                            <FileSelectorItem
                                key={task.info.path}
                                type="video"
                                onlySubtitle={props.config.only_subtitle}
                                mergedDuration={props.mergedDuration}
                                maxBitrate={props.maxBitrate}
                                args={props.config.multi_in_one ? props.mergedArgs : task.args}
                                output={props.config.multi_in_one ? null : props.renderOutput(task)}
                                locked={locked}
                                disable_remove={locked || index < props.disable_remove}
                                info={task.info}
                                path={task.info.path}
                                index={index}
                                extend={extend}
                                setExtend={setExtend}
                                onDelete={(path) =>
                                    props.setFiles(props.files.filter((task) => task.info.path !== path))
                                }
                            />
                        ))}
                    {props.type === "image" &&
                        props.visibleImages.map((task, index) => (
                            <FileSelectorItem
                                key={task.path}
                                type="image"
                                disable_remove={props.requiredPaths.has(task.path)}
                                info={task}
                                path={task.path}
                                index={index}
                                extend={extend}
                                setExtend={setExtend}
                                onDelete={() => props.setFiles(props.files.filter((file) => file !== task))}
                            />
                        ))}
                    {props.type === "llm" &&
                        props.files.map((path, index) => (
                            <FileSelectorItem
                                key={path[0]}
                                type="llm"
                                locked={locked}
                                disable_remove={locked || index < props.disable_remove}
                                path={path[0]}
                                lang={path[1]}
                                index={index}
                                onDelete={(path) =>
                                    props.setFiles(props.files.filter((file) => file[0] !== path))
                                }
                            />
                        ))}
                </DragDropProvider>
                {!locked && (
                    <FileSelectorAddNew
                        open={picker === "open"}
                        onClose={() => setPicker("closed")}
                        onAddingChange={(adding) => {
                            setPicker(adding ? "adding" : "closed");
                            props.onAddingChange?.(adding);
                        }}
                        onInsert={props.onInsert}
                        onCancel={props.onAddNewCancel}
                        filter={props.type === "llm" ? "subtitle" : props.type}
                    />
                )}
            </NobarOverflow>
        </>
    );
    return media ? <div className="media-files">{content}</div> : <Paper className="island">{content}</Paper>;
}

function InputSwitch({
    title,
    checked,
    disabled,
    onChange,
}: {
    title: string;
    checked: boolean;
    disabled?: boolean;
    onChange: (checked: boolean) => void;
}) {
    return (
        <Typography component="label" variant="body2" color="text.secondary">
            {title}
            <Switch
                size="small"
                checked={checked}
                disabled={disabled}
                onChange={(_, value) => onChange(value)}
            />
        </Typography>
    );
}

function FileSelectorTitle(props: FileSelectorProps & { count: number; onAdd?: () => void }) {
    const { count } = props;
    const title = props.type === "llm" ? "Subtitles" : props.type === "image" ? "Photos" : "Videos";
    const clear = () => props.setFiles([]);

    return (
        <IslandHeader
            title={
                <>
                    <CountTitle title={title} count={count} /> {count === 1 ? "file" : "files"}
                </>
            }
        >
            {props.type !== "llm" && (
                <Box
                    sx={{
                        display: "flex",
                        alignItems: "center",
                        gap: 1,
                        whiteSpace: "nowrap",
                        "& label": { display: "flex", alignItems: "center", gap: 1, fontSize: "0.8125rem" },
                        "@container (width < 30rem)": {
                            order: 1,
                            width: "100%",
                            justifyContent: "space-between",
                        },
                    }}
                >
                    {props.type === "image" ? (
                        <InputSwitch
                            title="Show AVIF"
                            checked={props.showAvif}
                            onChange={props.setShowAvif}
                        />
                    ) : (
                        <>
                            <InputSwitch
                                title="Show AV1"
                                checked={props.config.allow_av1}
                                onChange={(allow_av1) => props.setConfig({ ...props.config, allow_av1 })}
                                disabled={props.locked || props.config.only_subtitle}
                            />
                            <InputSwitch
                                title="Merge"
                                checked={props.config.multi_in_one}
                                onChange={(multi_in_one) =>
                                    props.setConfig({ ...props.config, multi_in_one })
                                }
                                disabled={props.locked || props.config.only_subtitle}
                            />
                        </>
                    )}
                </Box>
            )}
            <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                <Tooltip title="Clear" arrow>
                    <Box component="span" sx={{ display: "inline-flex" }}>
                        <IconButton color="error" aria-label="Clear" disabled={props.locked} onClick={clear}>
                            <ClearAllRoundedIcon />
                        </IconButton>
                    </Box>
                </Tooltip>
                {!props.locked && (
                    <Button
                        size="small"
                        variant="contained"
                        startIcon={<AddRoundedIcon />}
                        disabled={!props.onAdd}
                        onClick={props.onAdd}
                    >
                        Add
                    </Button>
                )}
            </Box>
        </IslandHeader>
    );
}

function FileSummary({
    name,
    title = name,
    details,
}: {
    name: string;
    title?: string;
    details: (string | false)[];
}) {
    return (
        <Box component="span" sx={{ flex: 1, minWidth: 0 }}>
            <Typography component="span" noWrap title={title} sx={{ display: "block", fontWeight: 600 }}>
                {name}
            </Typography>
            {details.map((line) =>
                line ? (
                    <Typography
                        key={line}
                        component="span"
                        variant="body2"
                        color="text.secondary"
                        className="numeric"
                        sx={{ display: "block" }}
                    >
                        {line}
                    </Typography>
                ) : null,
            )}
        </Box>
    );
}

type FileSelectorItemProps = {
    path: string;
    index: number;
    locked?: boolean;
    disable_remove: boolean;
    onDelete: (path: string) => void;
} & (
    | { type: "llm"; lang: LanguageKey }
    | (FileDetailsProps & {
          extend: string | null;
          setExtend: Dispatch<SetStateAction<string | null>>;
          output?: ReactNode;
      })
);

function FileSelectorItem(props: FileSelectorItemProps) {
    const name = props.path.slice(props.path.lastIndexOf("/") + 1);
    const { ref, handleRef } = useSortable({
        id: props.path,
        index: props.index,
        disabled: props.locked,
    });
    const remove = (
        <Tooltip title={props.disable_remove ? "This file must stay in the task." : "Remove file"}>
            <span>
                <IconButton
                    aria-label={`Remove ${name}`}
                    disabled={props.disable_remove}
                    onClick={() => props.onDelete(props.path)}
                    color="error"
                >
                    <RemoveCircleRoundedIcon fontSize="small" />
                </IconButton>
            </span>
        </Tooltip>
    );

    if (props.type === "llm") {
        return (
            <ListItem ref={ref} sx={{ gap: 1, flexShrink: 0, cursor: props.locked ? "default" : "grab" }}>
                {remove}
                <ListItemText
                    sx={{ color: "primary.main" }}
                    primary={
                        <b>
                            File <FileIndex position={props.index + 1} />
                        </b>
                    }
                    secondary={name}
                    slotProps={{ secondary: { noWrap: true, title: props.path } }}
                />
                <Typography sx={{ flexShrink: 0, maxWidth: "50%", textAlign: "end" }}>
                    {Language[props.lang]}
                </Typography>
            </ListItem>
        );
    }

    const { info, path } = props;
    const expanded = props.extend === path;
    const number = <FileIndex position={props.index + 1} className="task-file-number" />;
    const warning =
        props.type === "video" && !props.onlySubtitle && props.info.codec === "av1"
            ? "The original codec is AV1."
            : props.type === "image" && isAvif(props.info)
              ? "The original image is AVIF format."
              : null;
    const output =
        props.type === "video" ? (
            props.output
        ) : (
            <FileSummary
                name={`${props.info.output_name}.avif`}
                details={[props.info.output_pix_fmt, props.info.rotate !== null && Rotate[props.info.rotate]]}
            />
        );

    return (
        <Paper ref={ref} className="island media-file">
            <div className="file-row">
                {props.locked ? (
                    number
                ) : (
                    <ButtonBase ref={handleRef} className="file-grip" aria-label={`Reorder ${name}`}>
                        <DragIndicatorRoundedIcon fontSize="small" />
                        {number}
                    </ButtonBase>
                )}
                <ButtonBase
                    className="file-input"
                    aria-expanded={expanded}
                    title={path}
                    onClick={() => props.setExtend(expanded ? null : path)}
                >
                    <FileSummary
                        name={name}
                        title={path}
                        details={[
                            `${info.width} × ${info.height} · ${formatBytes(info.size)}`,
                            props.type === "video" &&
                                `${formatTimestamp(props.info.duration)} · ${props.info.frame_rate} fps · ${dynamicRange(props.info.color_transfer)}`,
                        ]}
                    />
                    {warning && (
                        <Tooltip title={warning}>
                            <WarningAmberRoundedIcon color="warning" fontSize="small" />
                        </Tooltip>
                    )}
                    {expanded ? <ExpandLessRoundedIcon /> : <ExpandMoreRoundedIcon />}
                </ButtonBase>
                {output && (
                    <>
                        <span className="file-arrow">
                            <TaskArrow state="waiting" />
                        </span>
                        <div className="file-output">{output}</div>
                    </>
                )}
                {remove}
            </div>
            <Collapse in={expanded} timeout="auto" unmountOnExit>
                <FileDetails {...props} />
            </Collapse>
        </Paper>
    );
}

function FileSelectorAddNew({
    open,
    onClose,
    onInsert,
    onCancel,
    onAddingChange,
    filter,
}: {
    open: boolean;
    onClose: () => void;
    onAddingChange: (adding: boolean) => void;
    onInsert: (path: string | string[]) => Promise<void>;
    onCancel?: () => void;
    filter: "video" | "image" | "subtitle";
}) {
    const [inserting, setInserting] = useState<string | null>(null);

    const handleInsert = async (path: string, files?: string[]) => {
        setInserting(path);
        onAddingChange(true);
        try {
            if (!files) {
                await onInsert([path]);
            } else if (files.length < 30 || filter === "subtitle") {
                const prefix = path === "/" ? "/" : path + "/";
                await onInsert(files.map((file) => prefix + file));
            } else {
                await onInsert(path);
            }
        } finally {
            setInserting(null);
            onAddingChange(false);
        }
    };

    if (inserting) {
        return (
            <ListItem>
                <ListItemIcon sx={{ mr: 1 }}>
                    <CircularProgress size="26px" />
                </ListItemIcon>
                <ListItemText primary={`Inserting ${inserting} …`} sx={{ overflowWrap: "anywhere" }} />
                {onCancel && (
                    <Tooltip title="Cancel inserting" placement="bottom" arrow>
                        <IconButton onClick={onCancel}>
                            <CancelRoundedIcon color="error" />
                        </IconButton>
                    </Tooltip>
                )}
            </ListItem>
        );
    }

    if (!open) return null;

    return (
        <PathDialog
            purpose="input"
            label={`Add ${filter === "image" ? "an" : "a"} ${filter} file or directory`}
            filter={filter}
            onSelect={handleInsert}
            onClose={onClose}
        />
    );
}
