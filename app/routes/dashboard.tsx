import {
    Alert,
    Box,
    Button,
    ButtonBase,
    Chip,
    CircularProgress,
    Collapse,
    Divider,
    IconButton,
    Tooltip,
    LinearProgress,
    Paper,
    Stack,
    Typography,
} from "@mui/material";
import ExpandMore from "@mui/icons-material/ExpandMoreRounded";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Load, PauseButton } from "~/components/fleet";
import { api } from "~/hooks/api";
import { TaskDialog } from "~/components/task_list";
import TaskDetails from "~/components/task_details";
import LiveDialogue from "~/components/live_dialogue";
import type { ApiRunning } from "~/models/running";
import type { TaskInfo } from "~/models/task";
import { useNavigate } from "react-router";
import { ConfirmButton } from "~/components/action_dialog";
import {
    CountTitle,
    formatBytes,
    PhotoSummary,
    TaskFields,
    type TaskField,
} from "~/components/task_info";
import {
    type FleetDevice,
    deviceName,
    useFleet,
    useFleetAction,
} from "~/hooks/fleet";
import { duration, eta } from "~/models/duration";
import { islandGap } from "~/theme";

const labels = {
    video: "Video",
    photo: "Photos",
    whisper: "Whisper",
    llm: "Translation",
};
const phases = {
    checking: "Checking inputs",
    audio: "Extracting audio",
    whisper: "Transcribing",
    video: "Encoding video",
    photo: "Encoding photos",
    llm: "Translating",
    publishing: "Publishing",
};

function ProgressPanel({ task }: { task: ApiRunning }) {
    const action = useFleetAction();
    const [dialogueOpen, setDialogueOpen] = useState(false);
    const { metrics, phase, media_seconds: total } = task;
    const fields: TaskField[] = [
        ["Elapsed", duration(task.elapsed)],
        ["Remaining", eta(task.eta)],
    ];
    if (
        total &&
        (phase === "video" || phase === "audio" || phase === "whisper")
    ) {
        fields.push([
            "Media processed",
            `${duration((total * task.progress) / 100)} / ${duration(total)}`,
        ]);
    }
    if (phase === "photo") {
        const completed = Math.round(
            (task.progress * task.inputs.length) / 100,
        );
        fields.push(["Completed", `${completed} / ${task.inputs.length}`]);
        if (completed < task.inputs.length) {
            fields.push([
                "Current photo",
                task.inputs[completed].split("/").pop()!,
                "full",
            ]);
        }
    }
    if (phase === "video" || phase === "audio") {
        if (metrics.speed) fields.push(["Speed", metrics.speed]);
        if (metrics.bitrate) fields.push(["Bitrate", metrics.bitrate]);
        if (metrics.total_size && /^\d+$/.test(metrics.total_size)) {
            fields.push([
                "Output size",
                formatBytes(Number(metrics.total_size)),
            ]);
        }
        if (phase === "video") {
            if (metrics.frame) fields.push(["Frame", metrics.frame]);
            if (metrics.fps) fields.push(["FPS", metrics.fps]);
            if (metrics.stream_0_0_q) fields.push(["QP", metrics.stream_0_0_q]);
            if (metrics.dup_frames)
                fields.push(["Duplicated", metrics.dup_frames]);
            if (metrics.drop_frames)
                fields.push(["Dropped", metrics.drop_frames]);
        }
    }
    return (
        <Stack
            sx={{
                m: 1,
                mt: 0,
                p: 2,
                gap: 2,
                bgcolor: "action.hover",
                borderRadius: "14px",
                overflowWrap: "anywhere",
            }}
        >
            <Stack
                direction="row"
                sx={{
                    alignItems: "center",
                    gap: 1,
                    justifyContent: "space-between",
                    flexWrap: "wrap",
                }}
            >
                <Typography
                    variant="body2"
                    className="numeric"
                    sx={{ fontWeight: 650 }}
                >
                    {task.detail || phases[phase]}
                </Typography>
                <Stack direction="row" sx={{ gap: 1, ml: "auto" }}>
                    {task.kind === "llm" && (
                        <Button
                            size="small"
                            aria-haspopup="dialog"
                            onClick={() => setDialogueOpen(true)}
                        >
                            Live dialogue
                        </Button>
                    )}
                    <ConfirmButton
                        size="small"
                        color="error"
                        disabled={action.isPending}
                        question="Cancel this task and move it to Failed?"
                        onConfirm={() =>
                            action.mutate({
                                path: `task/running/cancel?uid=${task.uid}`,
                            })
                        }
                    >
                        Cancel task
                    </ConfirmButton>
                </Stack>
            </Stack>
            <TaskFields items={fields} />
            {dialogueOpen && (
                <LiveDialogue
                    task={task}
                    onClose={() => setDialogueOpen(false)}
                />
            )}
        </Stack>
    );
}

function RunningDialog({
    task,
    onClose,
}: {
    task: ApiRunning;
    onClose: () => void;
}) {
    const { data, isError } = useQuery({
        queryKey: ["task/running", task.uid],
        queryFn: ({ signal }) =>
            api
                .get("task/running", {
                    searchParams: { uid: task.uid },
                    signal,
                })
                .json<TaskInfo>(),
        retry: false,
        gcTime: 0,
    });
    return (
        <TaskDialog task={task} onClose={onClose}>
            {isError ? (
                <Alert severity="error">
                    Could not load running task details.
                </Alert>
            ) : data ? (
                <TaskDetails task={data} />
            ) : (
                <LinearProgress aria-label="Loading task details" />
            )}
        </TaskDialog>
    );
}

function RunningTask({ task }: { task: ApiRunning }) {
    const [expanded, setExpanded] = useState(false);
    const [details, setDetails] = useState(false);
    const toggle = expanded ? "Hide progress details" : "Show progress details";
    return (
        <Paper className="island" sx={{ position: "relative", minWidth: 0 }}>
            <ButtonBase
                component="div"
                aria-haspopup="dialog"
                onClick={() => setDetails(true)}
                sx={{
                    display: "grid",
                    gridTemplateColumns: "minmax(0, 1fr) auto",
                    gap: 1.5,
                    p: { xs: 2, sm: 2.5 },
                    width: "100%",
                    textAlign: "left",
                    borderRadius: "inherit",
                    "&:hover": { bgcolor: "action.hover" },
                    "&.Mui-focusVisible": {
                        outline: "2px solid currentColor",
                        outlineOffset: -2,
                    },
                }}
            >
                <Box sx={{ minWidth: 0 }}>
                    <Typography noWrap component="div" sx={{ fontWeight: 650 }}>
                        {task.photo_folder ? (
                            <PhotoSummary
                                folder={task.photo_folder}
                                count={task.inputs.length}
                            />
                        ) : (
                            <>
                                {task.inputs[0].split("/").pop()}
                                {task.inputs.length > 1 && (
                                    <span className="numeric">
                                        {" "}
                                        +{task.inputs.length - 1}
                                    </span>
                                )}
                            </>
                        )}
                    </Typography>
                    <Typography variant="body2" color="text.secondary" noWrap>
                        {task.worker_name} ·{" "}
                        {task.suspended ? "Paused" : phases[task.phase]}
                    </Typography>
                </Box>
                <Typography
                    className="numeric"
                    sx={{
                        mr: 5,
                        fontSize: { xs: "1rem", sm: "1.25rem" },
                        fontWeight: 700,
                    }}
                >
                    {task.progress.toFixed(1)}%
                </Typography>
                <LinearProgress
                    aria-label="Task progress"
                    variant="determinate"
                    value={task.progress}
                    color={task.suspended ? "warning" : "primary"}
                    sx={{ gridColumn: "1 / -1" }}
                />
                <Stack
                    direction="row"
                    sx={{
                        gridColumn: "1 / -1",
                        gap: 1,
                        alignItems: "center",
                        flexWrap: "wrap",
                    }}
                >
                    <Chip
                        size="small"
                        variant="outlined"
                        label={labels[task.kind]}
                    />
                    <Typography
                        variant="caption"
                        className="numeric"
                        color="text.secondary"
                        sx={{ mr: "auto" }}
                    >
                        #{task.uid}
                    </Typography>
                    <Typography variant="caption" className="numeric">
                        {duration(task.elapsed)} elapsed · ETA {eta(task.eta)}
                    </Typography>
                </Stack>
            </ButtonBase>
            <Tooltip title={toggle}>
                <IconButton
                    aria-label={toggle}
                    aria-expanded={expanded}
                    aria-controls={
                        expanded ? `progress-${task.uid}` : undefined
                    }
                    onClick={() => setExpanded(!expanded)}
                    sx={{
                        position: "absolute",
                        top: { xs: 2, sm: 2.5 },
                        right: 1.5,
                        bgcolor: expanded ? "action.selected" : "action.hover",
                    }}
                >
                    <ExpandMore
                        sx={{
                            transform: expanded ? "rotate(180deg)" : undefined,
                        }}
                    />
                </IconButton>
            </Tooltip>
            <Collapse in={expanded} id={`progress-${task.uid}`} unmountOnExit>
                <ProgressPanel task={task} />
            </Collapse>
            {details && (
                <RunningDialog task={task} onClose={() => setDetails(false)} />
            )}
        </Paper>
    );
}

function StatusCount({
    to,
    count,
    label,
    color,
}: {
    to: string;
    count: number;
    label: string;
    color?: string;
}) {
    const navigate = useNavigate();
    return (
        <ButtonBase onClick={() => navigate(to)} sx={{ color }}>
            <span className="numeric">{count}</span>&nbsp;{label}
        </ButtonBase>
    );
}

export default function Dashboard() {
    const navigate = useNavigate();
    const { data, isError } = useFleet<{
        devices: FleetDevice[];
        running: ApiRunning[];
        waiting: number;
        waiting_groups: number;
        waiting_llm: number;
        completed: number;
        failed: number;
    }>("dashboard");
    if (isError)
        return <Alert severity="error">Could not refresh the dashboard.</Alert>;
    if (!data) return <CircularProgress aria-label="Loading dashboard" />;
    return (
        <Stack sx={{ gap: islandGap }}>
            <Paper className="island" sx={{ p: 3 }}>
                <Stack
                    direction="row"
                    sx={{
                        alignItems: "center",
                        justifyContent: "space-between",
                        flexWrap: "wrap",
                        gap: 2,
                    }}
                >
                    <Typography variant="h5" sx={{ fontWeight: 700 }}>
                        Dashboard
                    </Typography>
                    <Stack
                        direction="row"
                        divider={
                            <Divider
                                flexItem
                                orientation="vertical"
                                sx={{ display: { xs: "none", sm: "block" } }}
                            />
                        }
                        sx={{
                            display: { xs: "grid", sm: "flex" },
                            gridTemplateColumns: "repeat(2, 1fr)",
                            gap: { xs: 1.5, md: 3 },
                        }}
                    >
                        <StatusCount
                            to="/waiting"
                            count={data.waiting_groups}
                            label="waiting"
                        />
                        <StatusCount
                            to="/llm-waiting"
                            count={data.waiting_llm}
                            label="translate"
                        />
                        <StatusCount
                            to="/completed"
                            count={data.completed}
                            label="completed"
                            color="success.main"
                        />
                        <StatusCount
                            to="/failed"
                            count={data.failed}
                            label="failed"
                            color={data.failed > 0 ? "error.main" : "inherit"}
                        />
                    </Stack>
                </Stack>
            </Paper>
            <Box
                sx={{
                    display: "grid",
                    gridTemplateColumns: {
                        xs: "1fr",
                        lg: "minmax(0, 1fr) minmax(320px, 433px)",
                    },
                    alignItems: "start",
                    gap: islandGap,
                }}
            >
                <Stack sx={{ minWidth: 0, gap: 1.5 }}>
                    <Paper className="island" sx={{ p: 3 }}>
                        <Typography variant="h6" sx={{ fontWeight: 650 }}>
                            <CountTitle
                                title="Running tasks"
                                count={data.running.length}
                            />
                        </Typography>
                        {!data.running.length && (
                            <Typography color="text.secondary" sx={{ py: 4 }}>
                                {data.waiting
                                    ? "Waiting for an available worker or manager."
                                    : "No tasks running. Add a task from the menu."}
                            </Typography>
                        )}
                    </Paper>
                    {data.running.map((task) => (
                        <RunningTask key={task.uid} task={task} />
                    ))}
                </Stack>
                <Paper
                    className="island"
                    sx={{ p: 3, minWidth: 0, maxWidth: 433 }}
                >
                    <Stack
                        direction="row"
                        sx={{
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 1,
                        }}
                    >
                        <Typography variant="h6" sx={{ fontWeight: 650 }}>
                            <CountTitle
                                title="Devices"
                                count={data.devices.length}
                            />
                        </Typography>
                        <Button
                            variant="contained"
                            onClick={() => navigate("/devices")}
                        >
                            Manage devices
                        </Button>
                    </Stack>
                    <Stack divider={<Divider />}>
                        {data.devices.map((d) => (
                            <Stack key={d.id} sx={{ py: 2, gap: 1.5 }}>
                                <Stack
                                    direction="row"
                                    sx={{
                                        alignItems: "center",
                                        justifyContent: "space-between",
                                        gap: 1,
                                    }}
                                >
                                    <Typography noWrap sx={{ fontWeight: 600 }}>
                                        {deviceName(d)}
                                    </Typography>
                                    <PauseButton device={d} />
                                </Stack>
                                {d.virtual ? (
                                    <Typography
                                        variant="body2"
                                        color="text.secondary"
                                        noWrap
                                    >
                                        OpenAI API · {d.config.model}
                                    </Typography>
                                ) : (
                                    <Load device={d} />
                                )}
                            </Stack>
                        ))}
                    </Stack>
                    {!data.devices.length && (
                        <Typography color="text.secondary" sx={{ py: 2 }}>
                            No workers connected.
                        </Typography>
                    )}
                </Paper>
            </Box>
        </Stack>
    );
}
