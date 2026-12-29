import {
    Alert,
    Box,
    Button,
    ButtonBase,
    Chip,
    CircularProgress,
    Collapse,
    Divider,
    LinearProgress,
    Paper,
    Stack,
    Typography,
} from "@mui/material";
import ExpandMore from "@mui/icons-material/ExpandMoreRounded";
import { useState } from "react";
import { useNavigate } from "react-router";
import { ConfirmButton } from "~/components/action_dialog";
import { PhotoSummary } from "~/components/task_info";
import { type FleetDevice, deviceName, Load, PauseButton, useFleet, useFleetAction } from "~/hooks/fleet";
import { duration, eta } from "~/models/duration";
import { islandGap } from "~/theme";

const labels = { video: "Video", photo: "Photos", whisper: "Whisper", llm: "Translation" };
interface Task {
    uid: number;
    device: string;
    kind: keyof typeof labels;
    progress: number;
    elapsed: number;
    eta: number;
    phase: string;
    suspended: boolean;
    detail: string;
    inputs: string[];
    photo_folder: string | null;
    outputs: string[];
    args: Record<string, unknown>;
    retry: number;
}

function RunningTask({ task, name }: { task: Task; name: string }) {
    const [expanded, setExpanded] = useState(false);
    const action = useFleetAction();
    return (
        <Box sx={{ py: 2 }}>
            <ButtonBase
                aria-expanded={expanded}
                onClick={() => setExpanded(!expanded)}
                sx={{ width: "100%", display: "flex", textAlign: "left", gap: 1.5 }}
            >
                <Chip
                    size="small"
                    variant="outlined"
                    sx={{ borderColor: "primary.main" }}
                    label={labels[task.kind]}
                />
                <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography noWrap sx={{ fontWeight: 600 }}>
                        {task.photo_folder ? (
                            <PhotoSummary folder={task.photo_folder} count={task.inputs.length} />
                        ) : (
                            <>
                                {task.inputs[0].split("/").pop()}
                                {task.inputs.length > 1 && ` +${task.inputs.length - 1}`}
                            </>
                        )}
                    </Typography>
                    <Typography variant="body2" color="text.secondary" noWrap>
                        {name} ·{" "}
                        {task.suspended
                            ? "Paused"
                            : task.phase === "audio"
                              ? "Extracting audio · " + task.detail
                              : task.detail}
                    </Typography>
                </Box>
                <Typography sx={{ fontWeight: 650 }}>{task.progress.toFixed(1)}%</Typography>
                <ExpandMore sx={{ transform: expanded ? "rotate(180deg)" : undefined }} />
            </ButtonBase>
            <LinearProgress
                aria-label="Task progress"
                variant="determinate"
                value={task.progress}
                sx={{ my: 1.5 }}
            />
            <Typography variant="caption">
                #{task.uid} · {duration(task.elapsed)} elapsed · ETA {eta(task.eta)}
            </Typography>
            <Collapse in={expanded} unmountOnExit>
                <Stack spacing={1} sx={{ mt: 2, overflowWrap: "anywhere" }}>
                    <Typography variant="body2">Input: {task.inputs.join(", ")}</Typography>
                    <Typography variant="body2">Output: {task.outputs.join(", ")}</Typography>
                    <Typography variant="body2">Retries: {task.retry}</Typography>
                    <Box component="pre" sx={{ fontSize: 13, whiteSpace: "pre-wrap" }}>
                        {JSON.stringify(task.args, null, 4)}
                    </Box>
                    <ConfirmButton
                        color="error"
                        disabled={action.isPending}
                        question="Cancel this task and move it to Failed?"
                        onConfirm={() => action.mutate({ path: `task/running/cancel?uid=${task.uid}` })}
                    >
                        Cancel task
                    </ConfirmButton>
                </Stack>
            </Collapse>
        </Box>
    );
}

export default function Dashboard() {
    const navigate = useNavigate();
    const { data, isError } = useFleet<{
        devices: FleetDevice[];
        running: Task[];
        waiting: number;
        failed: number;
    }>("dashboard");
    if (isError) return <Alert severity="error">Could not refresh the dashboard.</Alert>;
    if (!data) return <CircularProgress aria-label="Loading dashboard" />;
    const names = new Map(data.devices.map((d) => [d.id, deviceName(d)]));
    return (
        <Stack sx={{ gap: islandGap }}>
            <Paper className="island" sx={{ p: 3 }}>
                <Stack
                    direction="row"
                    sx={{ alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 2 }}
                >
                    <Typography variant="h5" sx={{ fontWeight: 700 }}>
                        Dashboard
                    </Typography>
                    <Stack
                        direction="row"
                        divider={<Divider flexItem orientation="vertical" />}
                        spacing={{ xs: 1.5, md: 3 }}
                    >
                        <ButtonBase onClick={() => navigate("/waiting")}>{data.waiting} waiting</ButtonBase>
                        <ButtonBase
                            onClick={() => navigate("/failed")}
                            sx={{ color: data.failed ? "error.main" : undefined }}
                        >
                            {data.failed} failed
                        </ButtonBase>
                    </Stack>
                </Stack>
            </Paper>
            <Box
                sx={{
                    display: "grid",
                    gridTemplateColumns: { xs: "1fr", lg: "minmax(0, 1.8fr) minmax(320px, 1fr)" },
                    alignItems: "start",
                    gap: islandGap,
                }}
            >
                <Paper className="island" sx={{ p: 3, minWidth: 0 }}>
                    <Typography variant="h6" sx={{ fontWeight: 650 }}>
                        Running tasks · {data.running.length}
                    </Typography>
                    <Stack divider={<Divider />}>
                        {data.running.map((task) => (
                            <RunningTask
                                key={task.uid}
                                task={task}
                                name={
                                    task.device === "manager"
                                        ? "Manager API"
                                        : (names.get(task.device) ?? "Disconnected")
                                }
                            />
                        ))}
                    </Stack>
                    {!data.running.length && (
                        <Typography color="text.secondary" sx={{ py: 4 }}>
                            {data.waiting
                                ? "Waiting for an available worker or manager."
                                : "No tasks running. Add a task from the menu."}
                        </Typography>
                    )}
                </Paper>
                <Paper className="island" sx={{ p: 3, minWidth: 0 }}>
                    <Stack
                        direction="row"
                        sx={{ alignItems: "center", justifyContent: "space-between", gap: 1 }}
                    >
                        <Typography variant="h6" sx={{ fontWeight: 650 }}>
                            Devices · {data.devices.length}
                        </Typography>
                        <Button variant="contained" onClick={() => navigate("/devices")}>
                            Manage devices
                        </Button>
                    </Stack>
                    <Stack divider={<Divider />}>
                        {data.devices.map((d) => (
                            <Stack key={d.id} sx={{ py: 2, gap: 1.5 }}>
                                <Stack
                                    direction="row"
                                    sx={{ alignItems: "center", justifyContent: "space-between", gap: 1 }}
                                >
                                    <Typography noWrap sx={{ fontWeight: 600 }}>
                                        {names.get(d.id)}
                                    </Typography>
                                    <PauseButton device={d} />
                                </Stack>
                                {d.virtual ? (
                                    <Typography variant="body2" color="text.secondary" noWrap>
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
