import {
    Box,
    Paper,
    Typography,
    Button,
    Switch,
    Divider,
    Collapse,
    ListItem,
    ListItemButton,
    ListItemIcon,
    ListItemText,
    CircularProgress,
    Tooltip,
    IconButton,
} from "@mui/material";
import CancelRoundedIcon from "@mui/icons-material/CancelRounded";
import ClearAllRoundedIcon from "@mui/icons-material/ClearAllRounded";
import AddRoundedIcon from "@mui/icons-material/AddRounded";
import ExpandLessRoundedIcon from "@mui/icons-material/ExpandLessRounded";
import ExpandMoreRoundedIcon from "@mui/icons-material/ExpandMoreRounded";
import RemoveCircleRoundedIcon from "@mui/icons-material/RemoveCircleRounded";
import WarningAmberRoundedIcon from "@mui/icons-material/WarningAmberRounded";

import { useState, type Dispatch, type SetStateAction } from "react";
import { DragDropProvider } from "@dnd-kit/react";
import { isSortable, useSortable } from "@dnd-kit/react/sortable";
import { arrayMove } from "@dnd-kit/helpers";

import type { VideoInfo, ImageInfo } from "~/models/task";
import { type LanguageKey, Language } from "~/models/const";
import type { LLMResponse, VideoResponse, VideoInsertConfig } from "./models";
import PathDialog from "~/components/path_dialog";
import { NobarOverflow } from "~/components/frame";
import { MediaInfo } from "~/components/task_info";
import { IslandHeader } from "./editor_layout";
import { isAvif } from "./file_paths";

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
    const openPicker = () => {
        setExtend(null);
        setPicker("open");
    };

    return (
        <Paper className="island">
            <FileSelectorTitle {...props} onAdd={picker === "adding" ? undefined : openPicker} />
            {props.duplicatePath !== undefined && (
                <Typography color="error" variant="body2" role="alert">
                    Duplicate input path: {props.duplicatePath}. Include each file only once.
                </Typography>
            )}
            <NobarOverflow>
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
        </Paper>
    );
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

function FileSelectorTitle(props: FileSelectorProps & { onAdd?: () => void }) {
    const count =
        props.type === "video"
            ? props.visibleVideos.length
            : props.type === "image"
              ? props.visibleImages.length
              : props.files.length;
    const clear = () => props.setFiles([]);

    return (
        <IslandHeader
            title={`Input(s) · ${count} ${count === 1 ? "file" : "files"}`}
            divider={props.type === "video"}
        >
            {props.type !== "llm" && (
                <Box
                    sx={{
                        display: "flex",
                        alignItems: "center",
                        gap: 1,
                        whiteSpace: "nowrap",
                        "& label": { display: "flex", alignItems: "center", gap: 1, fontSize: "0.8125rem" },
                        "@container (width < 31rem)": {
                            "& label": { flexDirection: "column", fontSize: "0.75rem", lineHeight: "16px" },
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
            <Box sx={{ display: "flex", alignItems: "center", gap: { xs: 2, lg: 3 } }}>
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

type FileSelectorItemProps = {
    path: string;
    index: number;
    locked?: boolean;
    disable_remove: boolean;
    onDelete: (path: string) => void;
} & (
    | { type: "llm"; lang: LanguageKey }
    | ({
          extend: string | null;
          setExtend: Dispatch<SetStateAction<string | null>>;
      } & ({ type: "image"; info: ImageInfo } | { type: "video"; info: VideoInfo; onlySubtitle: boolean }))
);

function FileSelectorItem(props: FileSelectorItemProps) {
    const name = props.path.split("/").pop();
    const warning =
        props.type === "video" && !props.onlySubtitle && props.info.codec === "av1"
            ? "The original codec is AV1."
            : props.type === "image" && isAvif(props.info)
              ? "The original image is AVIF format."
              : null;
    const { ref, isDragSource } = useSortable({
        id: props.path,
        index: props.index,
        disabled: props.locked,
    });

    return (
        <div ref={ref}>
            <ListItem disablePadding>
                <ListItemButton
                    aria-expanded={props.type !== "llm" ? props.extend === props.path : undefined}
                    onClick={(event) => {
                        if (props.type === "llm" || event.defaultPrevented || isDragSource) return;
                        props.setExtend((prev) => (prev === props.path ? null : props.path));
                    }}
                    sx={{ gap: 1, cursor: props.locked ? "pointer" : "grab" }}
                >
                    <ListItemIcon>
                        <Tooltip
                            title={props.disable_remove ? "This file must stay in the task." : ""}
                            placement="bottom"
                        >
                            <IconButton
                                disabled={props.disable_remove}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    props.onDelete(props.path);
                                }}
                            >
                                <RemoveCircleRoundedIcon
                                    color={props.disable_remove ? "disabled" : "error"}
                                />
                            </IconButton>
                        </Tooltip>
                    </ListItemIcon>
                    <ListItemText
                        sx={{
                            color: (theme) => theme.vars?.palette.primary.main,
                            whiteSpace: "nowrap",
                            overflow: "hidden",
                        }}
                        secondary={props.type === "image" ? `${name} → ${props.info.output_name}.avif` : name}
                    >
                        <b>File {props.index + 1}</b>
                    </ListItemText>
                    {props.type === "llm" && (
                        <Typography sx={{ flexShrink: 0, maxWidth: "50%", textAlign: "end" }}>
                            {Language[props.lang]}
                        </Typography>
                    )}
                    {warning && (
                        <ListItemIcon>
                            <Tooltip title={warning}>
                                <WarningAmberRoundedIcon color="warning" />
                            </Tooltip>
                        </ListItemIcon>
                    )}
                    {props.type !== "llm" && (
                        <ListItemIcon>
                            {props.extend === props.path ? (
                                <ExpandLessRoundedIcon />
                            ) : (
                                <ExpandMoreRoundedIcon />
                            )}
                        </ListItemIcon>
                    )}
                </ListItemButton>
            </ListItem>
            {props.type !== "llm" && (
                <Collapse in={props.extend === props.path} timeout="auto" unmountOnExit>
                    <Box sx={{ display: "flex", flexDirection: "column", gap: 1 }}>
                        <Divider />
                        <MediaInfo file={props.info} editor />
                        <Divider />
                    </Box>
                </Collapse>
            )}
        </div>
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
