import {
    Alert,
    Badge,
    Box,
    Chip,
    DialogContent,
    DialogTitle,
    IconButton,
    LinearProgress,
    ListItemIcon,
    MenuItem,
    Paper,
    Stack,
    Tab,
    Tabs,
    Tooltip,
} from "@mui/material";
import { useForkRef } from "@mui/material/utils";
import Close from "@mui/icons-material/CloseRounded";
import Completed from "@mui/icons-material/CheckCircleRounded";
import Failed from "@mui/icons-material/ErrorOutlineRounded";
import Waiting from "@mui/icons-material/ScheduleRounded";
import Running from "@mui/icons-material/PlayCircleOutlineRounded";
import Paused from "@mui/icons-material/PauseCircleOutlineRounded";
import Delete from "@mui/icons-material/DeleteOutlineRounded";
import Check from "@mui/icons-material/CheckRounded";
import Filter from "@mui/icons-material/FilterListRounded";
import { useState, type ReactNode, type Ref } from "react";
import { autoHideScrollbar } from "./frame";
import IconMenu from "./icon_menu";
import TaskArrow from "./task_arrow";
import { CountTitle, PhotoSummary, TaskFields, type TaskField } from "./task_info";
import Dialog from "./action_dialog";
import { NoContent } from "./no_content";
import { formatFinish, taskTime, useTaskTime } from "~/hooks/task_time";
import { Language } from "~/models/const";
import { duration, eta, sumConsumed } from "~/models/duration";
import type { ApiRunning } from "~/models/running";
import { stages, type ApiWaiting, type TaskGroup } from "~/models/waiting";
import TaskDetails from "./task_details";
import type { ApiCompleted } from "~/models/completed";
import type { ApiFailed } from "~/models/failed";
import { SettingTitleFrame } from "~/components/settings/frame";
import { islandGap } from "~/theme";
import "./task_list.css";
import "./task_dialog.css";

type Task = ApiWaiting | ApiCompleted | ApiFailed;
const kinds = ["video", "photo", "whisper", "llm"] as const;
type Kind = (typeof kinds)[number];
const labels = { video: "Video", photo: "Photo", whisper: "Subtitle", llm: "Translate" };

function taskTypes(task: TaskGroup<Task | ApiRunning>) {
    const parts = stages(task);
    return kinds.filter((kind) =>
        parts.some((part) => ("kind" in part ? part.kind === kind : part.type.includes(kind))),
    );
}

export function stageLabel(task: Task | ApiRunning) {
    if ("kind" in task) return labels[task.kind];
    return task.type === "photo" || task.type === "video" || task.type === "llm"
        ? labels[task.type]
        : labels.whisper;
}

function TaskFilter({ selected, onChange }: { selected: Kind[]; onChange: (kinds: Kind[]) => void }) {
    return (
        <IconMenu
            multiple
            disabled={false}
            label="Filter tasks"
            icon={
                <Badge color="primary" badgeContent={selected.length}>
                    <Filter />
                </Badge>
            }
        >
            <MenuItem
                divider
                role="menuitemcheckbox"
                aria-checked={!selected.length}
                onClick={() => onChange([])}
            >
                <ListItemIcon>{!selected.length && <Check />}</ListItemIcon>
                All tasks
            </MenuItem>
            {kinds.map((kind) => {
                const checked = selected.includes(kind);
                return (
                    <MenuItem
                        key={kind}
                        role="menuitemcheckbox"
                        aria-checked={checked}
                        onClick={() =>
                            onChange(checked ? selected.filter((item) => item !== kind) : [...selected, kind])
                        }
                    >
                        <ListItemIcon>{checked && <Check />}</ListItemIcon>
                        {labels[kind]}
                    </MenuItem>
                );
            })}
        </IconMenu>
    );
}

export function TaskList<T extends Task>({
    title,
    summary,
    tasks,
    filterable = true,
    error,
    controls,
    children,
    scrollRef,
}: {
    title: string;
    summary?: ReactNode;
    tasks: TaskGroup<T>[] | undefined;
    filterable?: boolean;
    error: boolean;
    controls?: ReactNode;
    children: (visible: TaskGroup<T>[]) => ReactNode;
    scrollRef?: Ref<HTMLDivElement>;
}) {
    const [selected, setSelected] = useState<Kind[]>([]);
    const listRef = useForkRef<HTMLDivElement>(scrollRef, autoHideScrollbar);
    const visible = selected.length
        ? tasks?.filter((task) => taskTypes(task).some((kind) => selected.includes(kind)))
        : tasks;
    const count = selected.length && tasks ? `${visible?.length} / ${tasks.length}` : tasks?.length;
    return (
        <Stack sx={{ height: "100%", gap: islandGap }}>
            <SettingTitleFrame
                title={count === undefined ? title : <CountTitle title={title} count={count} />}
                summary={summary}
            >
                {(filterable || controls) && (
                    <Stack direction="row" sx={{ alignItems: "center", gap: 1, flexWrap: "wrap" }}>
                        {filterable && <TaskFilter selected={selected} onChange={setSelected} />}
                        {controls}
                    </Stack>
                )}
            </SettingTitleFrame>
            <Paper
                ref={listRef}
                className="island task-list auto-hide-scrollbar"
                sx={{ minHeight: 0, overflow: "auto", flex: 1 }}
            >
                {error ? (
                    <Alert severity="error">Could not load {title.toLowerCase()} tasks.</Alert>
                ) : !visible ? (
                    <LinearProgress aria-label={`Loading ${title}`} />
                ) : !tasks?.length ? (
                    <NoContent title={title === "Translations" ? "translation" : title.toLowerCase()} />
                ) : visible.length ? (
                    <div className="task-grid">{children(visible)}</div>
                ) : (
                    <NoContent title="matching" />
                )}
            </Paper>
        </Stack>
    );
}

const dateFormat = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });

function TaskTime({ value, label }: { value: string | number | null; label: string }) {
    const { date, days } = useTaskTime(value);
    if (!date)
        return (
            <span title="Finish time unavailable" aria-label="Finish time unavailable">
                —
            </span>
        );
    const time = taskTime.format(date);
    const history = typeof value === "string";
    const full = label + ": " + (history ? dateFormat.format(date) + " " + time : formatFinish(date));
    return (
        <time dateTime={date.toISOString()} title={full} aria-label={full}>
            {history && <small>{dateFormat.format(date)}</small>}
            {time}
            {days > 0 && (
                <small className="task-days">
                    + {days} {days === 1 ? "day" : "days"}
                </small>
            )}
        </time>
    );
}

function FilePath({ path, folder = false }: { path: string; folder?: boolean }) {
    const end = folder ? 0 : path.lastIndexOf("/") + 1;
    return (
        <span className="task-path" title={path}>
            {end > 0 && <small>{path.slice(0, end)}</small>}
            <strong>{path.slice(end)}</strong>
        </span>
    );
}

function queueNumber(position: number) {
    return "No." + String(position).padStart(3, "0");
}

function rowTiming(parts: Task[]) {
    let latest: string | number | null = null;
    let partial = false;
    let execution = 0;
    const consumed: string[] = [];
    for (const part of parts) {
        let finish: string | number | null;
        if ("estimated_finish" in part) {
            finish = part.estimated_finish;
            execution += part.planned_eta ?? part.eta ?? 0;
            // A placed Whisper job can have an audio ETA but no recognition ETA.
            // Its requested translation gets a separate forecast only after publication.
            const missingPhase = part.type === "whisper" && part.device && !finish;
            if (part.type === "whisper_llm" || missingPhase || (parts.length > 1 && !finish)) {
                partial = true;
                finish ??= part.earliest_finish ?? part.eta;
            }
        } else if ("finished_time" in part) {
            finish = part.finished_time;
            consumed.push(part.total_consumed);
        } else {
            finish = part.time;
        }
        if (finish && (!latest || finish > latest)) latest = finish;
    }
    return { latest, partial, execution, consumed };
}

export function TaskRow({
    task,
    translationQueue = false,
    position,
    onDelete,
    actions,
    ref,
}: {
    task: TaskGroup<Task>;
    translationQueue?: boolean;
    position?: number;
    onDelete: () => void;
    actions?: ReactNode;
    ref?: Ref<HTMLDivElement>;
}) {
    const [details, setDetails] = useState(false);
    const waiting = "estimated_finish" in task;
    const completed = "finished_time" in task;
    const photos = task.type === "photo";
    const translating = translationQueue && waiting && task.type === "llm";
    const parts = stages<Task>(task);
    const inputs = task.display.inputs;
    const outputs = parts.flatMap((part) => part.display.outputs);
    const { latest, partial, execution, consumed } = rowTiming(parts);
    const finishLabel = partial && latest ? "Not earlier than" : "Estimated finish";
    const deleteLabel = completed
        ? "Delete from history"
        : parts.some((part) => "pending" in part && part.pending)
          ? "Delete waiting video only"
          : "Delete task";
    return (
        <div
            className={
                translating
                    ? "task-row waiting translation"
                    : waiting
                      ? "task-row waiting"
                      : "task-row history"
            }
            ref={ref}
            role="group"
        >
            <div
                className="task-open"
                role="button"
                tabIndex={0}
                aria-haspopup="dialog"
                onClick={(event) => {
                    if (!event.defaultPrevented) setDetails(true);
                }}
                onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        setDetails(true);
                    }
                }}
            >
                <div className="task-start">
                    {waiting ? (
                        <strong>{position !== undefined && queueNumber(position)}</strong>
                    ) : (
                        <TaskTime label={completed ? "Finished" : "Failed"} value={latest} />
                    )}
                </div>
                {!translating && (
                    <div className="task-tags">
                        {taskTypes(task).map((type) => (
                            <Chip
                                key={type}
                                size="small"
                                variant="outlined"
                                sx={{ borderColor: "primary.main" }}
                                label={labels[type]}
                            />
                        ))}
                    </div>
                )}
                <div className="task-input">
                    {photos ? (
                        <PhotoSummary folder={inputs[0]} count={task.input.length} />
                    ) : (
                        <>
                            <FilePath path={inputs[0]} />
                            {task.type !== "llm" && task.input.length > 1 && (
                                <span className="task-count">+{task.input.length - 1}</span>
                            )}
                        </>
                    )}
                </div>
                {translating && <strong className="task-language">{Language[task.args.original]}</strong>}
                <div className="task-transfer">
                    {completed && <span title="Time consumed">{sumConsumed(consumed)}</span>}
                    <TaskArrow state={waiting ? "waiting" : completed ? "completed" : "failed"} />
                </div>
                <div className="task-output">
                    {translating ? (
                        <strong>{Language[task.args.destination]}</strong>
                    ) : (
                        outputs.map((path) => (
                            <FilePath
                                key={path}
                                path={
                                    waiting && task.type !== "photo"
                                        ? path.slice(path.lastIndexOf("/") + 1)
                                        : path
                                }
                                folder={task.type === "photo"}
                            />
                        ))
                    )}
                </div>
                {waiting && (
                    <div className="task-finish">
                        {task.pending ? (
                            "Awaiting subtitles"
                        ) : (
                            <>
                                <small>{finishLabel}</small>
                                <TaskTime value={latest} label={finishLabel} />
                                <small title="Estimated execution time">
                                    {partial && execution > 0 && "≥ "}
                                    {eta(execution)}
                                </small>
                            </>
                        )}
                    </div>
                )}
            </div>
            <div className="task-actions" onPointerDown={(event) => event.stopPropagation()}>
                {actions}
                {!(waiting && task.pending) && (
                    <Tooltip title={deleteLabel}>
                        <IconButton aria-label={deleteLabel} color="error" onClick={onDelete}>
                            <Delete />
                        </IconButton>
                    </Tooltip>
                )}
            </div>
            {details && <GroupDialog task={task} position={position} onClose={() => setDetails(false)} />}
        </div>
    );
}

function GroupDialog({
    task,
    position,
    onClose,
}: {
    task: TaskGroup<Task>;
    position?: number;
    onClose: () => void;
}) {
    const [selected, setSelected] = useState(task.uid);
    const parts = stages<Task>(task);
    const current = parts.find((part) => part.uid === selected) ?? task;
    return (
        <TaskDialog
            task={current}
            position={position}
            onClose={onClose}
            tabs={
                parts.length > 1 && (
                    <Tabs
                        value={current.uid}
                        onChange={(_, value) => setSelected(value)}
                        aria-label="Task stages"
                    >
                        {parts.map((part) => (
                            <Tab key={part.uid} value={part.uid} label={stageLabel(part)} />
                        ))}
                    </Tabs>
                )
            }
        >
            <TaskDetails task={current} />
        </TaskDialog>
    );
}

export function TaskDialog({
    task,
    position,
    onClose,
    children,
    tabs,
}: {
    task: Task | ApiRunning;
    position?: number;
    onClose: () => void;
    children: ReactNode;
    tabs?: ReactNode;
}) {
    const waiting = "estimated_finish" in task;
    const completed = "finished_time" in task;
    const running = "phase" in task;
    const { date: finish } = useTaskTime(
        running ? null : waiting ? task.estimated_finish : completed ? task.finished_time : task.time,
    );
    const facts: TaskField[] = [
        [waiting ? "Planned worker" : "Worker", task.worker_name ?? "Unassigned"],
        [
            waiting ? "Stage estimate" : "Estimate at dispatch",
            eta((waiting ? task.planned_eta : task.dispatch_eta) ?? 0),
        ],
    ];
    if (running) {
        facts.push(["Elapsed", duration(task.elapsed)], ["Remaining", eta(task.eta)]);
    } else {
        facts.push([
            waiting ? "Estimated finish" : completed ? "Finished" : "Failed",
            finish ? (waiting ? formatFinish(finish) : finish.toLocaleString()) : "—",
        ]);
    }
    if (completed) facts.push(["Time spent", task.total_consumed]);
    facts.push(["Retries", task.retry]);
    const status = waiting
        ? "Waiting"
        : completed
          ? "Completed"
          : !running
            ? "Failed"
            : task.suspended
              ? "Paused"
              : "Running";
    const statusIcons = {
        Waiting: <Waiting />,
        Completed: <Completed color="success" />,
        Failed: <Failed color="error" />,
        Paused: <Paused />,
        Running: <Running />,
    };

    return (
        <Dialog
            open
            fullWidth
            maxWidth="lg"
            onClose={onClose}
            slotProps={{
                paper: {
                    className: "task-dialog",
                    sx: {
                        bgcolor: "background.default",
                        backgroundImage: "none",
                        borderRadius: "28px",
                        m: { xs: 1, sm: 4 },
                        width: { xs: "calc(100% - 16px)", sm: "calc(100% - 64px)" },
                        maxHeight: { xs: "calc(100% - 16px)", sm: "calc(100% - 64px)" },
                    },
                },
            }}
        >
            <Box sx={{ display: "flex", alignItems: "center", px: { xs: 2, sm: 3 }, py: 2, gap: 1 }}>
                <DialogTitle sx={{ p: 0, flex: 1, fontWeight: 700, lineHeight: 1.3 }}>
                    {stageLabel(task)}
                    <span className="task-identity">
                        Task #{task.group_uid}
                        {task.uid !== task.group_uid && ` · Stage #${task.uid}`}
                        {position !== undefined && ` · Queue ${queueNumber(position)}`}
                    </span>
                </DialogTitle>
                <Chip
                    variant="outlined"
                    size="small"
                    icon={statusIcons[status]}
                    label={status}
                    sx={{ bgcolor: "background.paper", fontWeight: 600, borderColor: "divider" }}
                />
                <IconButton aria-label="Close task details" onClick={onClose}>
                    <Close />
                </IconButton>
            </Box>
            <DialogContent sx={{ px: { xs: 1.5, sm: 2.5 }, pt: 0, pb: 2.5 }}>
                <Stack sx={{ gap: { xs: 1.5, sm: 2 } }}>
                    {tabs}
                    {waiting && task.pending && (
                        <Alert severity="info">Waiting for Whisper to publish the subtitles.</Alert>
                    )}
                    <Paper className="island task-overview">
                        <TaskFields items={facts} />
                    </Paper>
                    {"error" in task &&
                        task.error.map((message, i) => (
                            <Alert
                                key={i}
                                severity="error"
                                sx={{
                                    borderRadius: "16px",
                                    whiteSpace: "pre-wrap",
                                    overflowWrap: "anywhere",
                                }}
                            >
                                <strong>
                                    Attempt <span className="numeric">{i + 1}</span>
                                </strong>
                                <div>{message}</div>
                            </Alert>
                        ))}
                    {children}
                </Stack>
            </DialogContent>
        </Dialog>
    );
}
