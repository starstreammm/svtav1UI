import {
    Alert,
    Box,
    Button,
    ButtonBase,
    Chip,
    CircularProgress,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    Divider,
    IconButton,
    ListItemIcon,
    MenuItem,
    Paper,
    Stack,
    TextField,
    Tooltip,
    Typography,
} from "@mui/material";
import DeviceInfoDialog, { Abilities } from "~/components/device_info_dialog";
import DeviceSettingsFiles from "~/components/device_settings_files";
import IconMenu from "~/components/icon_menu";
import { PathField } from "~/components/path_dialog";
import WorkerAvailability, { PauseTimeDialog } from "~/components/worker_availability";
import More from "@mui/icons-material/MoreHorizRounded";
import Delete from "@mui/icons-material/DeleteOutlineRounded";
import Power from "@mui/icons-material/PowerSettingsNewRounded";
import Settings from "@mui/icons-material/SettingsOutlined";
import Info from "@mui/icons-material/InfoOutlined";
import Add from "@mui/icons-material/AddRounded";
import Computer from "@mui/icons-material/ComputerRounded";
import Cloud from "@mui/icons-material/CloudOutlined";
import PrefixRules from "~/components/prefix_rules";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { HTTPError } from "ky";
import ActionDialog from "~/components/action_dialog";
import VirtualDeviceDialog from "~/components/virtual_device_dialog";
import { islandGap } from "~/theme";
import { SettingTitleFrame } from "~/components/settings/frame";
import { Load, PauseButton } from "~/components/fleet";
import { api } from "~/hooks/api";
import {
    type Device,
    type FleetDevice,
    deviceName,
    gib,
    useFleet,
    useFleetAction,
} from "~/hooks/fleet";
import { pushError, pushMsg } from "~/components/error_popout";

interface Invitation {
    id: string;
    code: string;
}

function DeviceActions({ device, onSettings }: { device: FleetDevice; onSettings: () => void }) {
    const action = useFleetAction();
    const [dialog, setDialog] = useState<"delete" | "power" | "info" | "llm" | null>(null);
    const close = () => setDialog(null);
    const base = "devices/" + device.id;
    const blocked = device.virtual && device.offline && !device.draining;
    const canStop = device.virtual ? !blocked : device.online && device.can_stop;
    const canLoad = !device.virtual && Object.keys(device.inventory.plugins).length > 0;
    const powerPath = base + (device.virtual ? "/offline?offline=true&mode=" : "/stop?mode=");
    const takeOffline = (mode: "drain" | "instant") =>
        action.mutate({ path: powerPath + mode }, { onSettled: close });
    return (
        <Stack direction="row" sx={{ justifyContent: "flex-end", alignItems: "center", mt: "auto", pt: 1 }}>
            <IconMenu label="More" icon={<More />} disabled={action.isPending}>
                <MenuItem onClick={() => setDialog("delete")} sx={{ color: "error.main" }}>
                    <ListItemIcon>
                        <Delete color="error" fontSize="small" />
                    </ListItemIcon>
                    Delete
                </MenuItem>
                {(device.virtual || canStop) && (
                    <MenuItem
                        sx={{ color: blocked ? undefined : "warning.main" }}
                        onClick={() =>
                            blocked
                                ? action.mutate({ path: base + "/offline?offline=false" })
                                : setDialog("power")
                        }
                    >
                        <ListItemIcon>
                            <Power color={blocked ? "inherit" : "warning"} fontSize="small" />
                        </ListItemIcon>
                        {blocked ? "Bring online" : "Offline"}
                    </MenuItem>
                )}
                <MenuItem onClick={onSettings}>
                    <ListItemIcon>
                        <Settings fontSize="small" />
                    </ListItemIcon>
                    Settings
                </MenuItem>
            </IconMenu>
            {!device.draining && (
                <PauseButton device={device} onPauseLLM={canLoad ? () => setDialog("llm") : undefined} />
            )}
            {dialog === "llm" && <PauseTimeDialog device={device} llm onClose={close} />}
            {!device.draining && <WorkerAvailability device={device} />}
            <Tooltip title="Info">
                <IconButton aria-label="Info" onClick={() => setDialog("info")}>
                    <Info />
                </IconButton>
            </Tooltip>
            {dialog === "info" && <DeviceInfoDialog device={device} onClose={close} />}
            {dialog === "power" && (
                <ActionDialog open onClose={action.isPending ? undefined : close} maxWidth="sm">
                    <DialogTitle sx={{ overflowWrap: "anywhere" }}>
                        Take {deviceName(device)} offline?
                    </DialogTitle>
                    <DialogContent>
                        <Stack spacing={1.5}>
                            <Typography>
                                <strong>After current work:</strong> finish all active tasks and save their
                                output. No new tasks will start.
                            </Typography>
                            <Typography>
                                <strong>Immediately:</strong> stop unfinished tasks, delete their temporary
                                files and return them to Waiting without using a retry.
                            </Typography>
                            <Typography variant="body2" color="text.secondary">
                                {device.virtual ? (
                                    "To reconnect, choose More → Bring online."
                                ) : (
                                    <>
                                        Pairing and settings will be kept. To reconnect, run{" "}
                                        <code>
                                            {device.background ? "svt-worker run -d" : "svt-worker run"}
                                        </code>{" "}
                                        on that device.
                                    </>
                                )}
                            </Typography>
                        </Stack>
                    </DialogContent>
                    <DialogActions
                        disableSpacing
                        sx={{
                            gap: 1,
                            p: 2,
                            flexDirection: { xs: "column-reverse", sm: "row" },
                            alignItems: "stretch",
                        }}
                    >
                        <Button
                            sx={{ color: "text.secondary" }}
                            disabled={!canStop || action.isPending}
                            loading={action.isPending && action.variables?.path === powerPath + "instant"}
                            onClick={() => takeOffline("instant")}
                        >
                            Immediately
                        </Button>
                        <Button
                            variant="outlined"
                            color="inherit"
                            disabled={!canStop || device.draining || action.isPending}
                            loading={action.isPending && action.variables?.path === powerPath + "drain"}
                            onClick={() => takeOffline("drain")}
                        >
                            After current work
                        </Button>
                        <Button
                            variant="contained"
                            autoFocus
                            data-dialog-confirm
                            disabled={action.isPending}
                            onClick={close}
                        >
                            Cancel
                        </Button>
                    </DialogActions>
                </ActionDialog>
            )}
            {dialog === "delete" && (
                <ActionDialog open onClose={action.isPending ? undefined : close}>
                    <DialogTitle>
                        {device.virtual
                            ? "Delete this virtual device and its saved API key?"
                            : "Delete this worker and revoke its certificate?"}
                    </DialogTitle>
                    <DialogActions>
                        <Button disabled={action.isPending} onClick={close}>
                            Cancel
                        </Button>
                        <Button
                            variant="contained"
                            color="error"
                            loading={action.isPending}
                            data-dialog-confirm
                            onClick={() =>
                                action.mutate({ path: base, method: "delete" }, { onSettled: close })
                            }
                        >
                            Delete
                        </Button>
                    </DialogActions>
                </ActionDialog>
            )}
        </Stack>
    );
}

function Editor({ device, onClose }: { device: Device; onClose: () => void }) {
    const [config, setConfig] = useState(device.config);
    const [editingName, setEditingName] = useState(false);
    const rename = useFleetAction();
    const action = useFleetAction();
    const { mutate: checkTools, isPending: checking } = useFleetAction();
    const errorData = action.error instanceof HTTPError ? action.error.data : null;
    const checkPath = `devices/${device.id}/check`;
    const setupCheckStarted = useRef(false);
    useEffect(() => {
        if (!device.setup_pending || !device.online || setupCheckStarted.current) return;
        setupCheckStarted.current = true;
        checkTools({ path: checkPath });
    }, [device.setup_pending, device.online, checkTools, checkPath]);

    const { presence } = device;
    const info = device.inventory;
    const name = config.alias || info.name;
    const plugins = presence?.llm ?? [];
    const busy = config.llm_busy;
    const zone = busy?.zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
    const invalidBusy = busy && (!busy.start || !busy.end || busy.start === busy.end);
    const change = (patch: Partial<Device["config"]>) => setConfig((prev) => ({ ...prev, ...patch }));
    const saveName = (value: string) => {
        setEditingName(false);
        const alias = value.trim();
        if ((alias || info.name) === name) return;
        change({ alias });
        rename.mutate(
            { path: `devices/${device.id}/name`, method: "put", json: { name: alias } },
            { onError: () => change({ alias: config.alias }) },
        );
    };
    return (
        <Dialog open fullWidth maxWidth="md" onClose={action.isPending ? undefined : onClose}>
            <DialogTitle sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
                {device.setup_pending ? "Set up device" : "Device settings"} ·
                {editingName ? (
                    <TextField
                        autoFocus
                        variant="standard"
                        defaultValue={name}
                        onFocus={(event) => event.target.select()}
                        onBlur={(event) => saveName(event.target.value)}
                        slotProps={{
                            input: { sx: { font: "inherit" } },
                            htmlInput: {
                                "aria-label": "Device name",
                                onKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => {
                                    if (event.nativeEvent.isComposing) return;
                                    if (event.key === "Enter") event.currentTarget.blur();
                                    if (event.key === "Escape") {
                                        event.stopPropagation();
                                        setEditingName(false);
                                    }
                                },
                            },
                        }}
                    />
                ) : (
                    <ButtonBase
                        aria-label={`Edit device name: ${name}`}
                        disabled={rename.isPending || action.isPending}
                        onClick={() => setEditingName(true)}
                        sx={{ font: "inherit", overflowWrap: "anywhere", textAlign: "left", cursor: "text" }}
                    >
                        {name}
                    </ButtonBase>
                )}
            </DialogTitle>
            <DialogContent dividers inert={action.isPending}>
                <Stack sx={{ gap: 2.5 }}>
                    {device.paused && !device.draining && (
                        <Alert severity="info">
                            {device.setup_pending
                                ? "This worker is paused until you save its initial settings. Saving enables it to accept tasks."
                                : "This device is paused. Save your settings, then resume it to accept tasks."}
                        </Alert>
                    )}
                    <Stack sx={{ gap: 1 }}>
                        <Stack direction="row" sx={{ alignItems: "center", justifyContent: "space-between" }}>
                            <Typography variant="h6">Installed tools</Typography>
                            {!device.setup_pending && (
                                <Button
                                    variant="outlined"
                                    disabled={!device.online || action.isPending}
                                    loading={checking}
                                    onClick={() => checkTools({ path: checkPath })}
                                >
                                    Check
                                </Button>
                            )}
                        </Stack>
                        <Typography variant="body2" color="text.secondary">
                            {device.online
                                ? "The files found determine which model settings appear. This check does not run tools or change task eligibility."
                                : "Connect the worker to check for installed tools."}
                        </Typography>
                        {checking ? (
                            <Typography variant="body2" role="status">
                                Checking for FFmpeg, whisper-cli and LLM plugins…
                            </Typography>
                        ) : presence ? (
                            <Typography variant="body2" role="status" sx={{ overflowWrap: "anywhere" }}>
                                Last check: FFmpeg {presence.ffmpeg ? "found" : "missing"} · whisper-cli{" "}
                                {presence.whisper ? "found" : "missing"} · LLM plugins:{" "}
                                {presence.llm.join(", ") || "none found"}
                            </Typography>
                        ) : null}
                    </Stack>
                    {presence?.whisper && (
                        <>
                            <Divider />
                            <Typography variant="h6">Whisper models</Typography>
                            <PathField
                                purpose="model"
                                device={device}
                                label="Whisper model"
                                value={config.asr_model}
                                onChange={(path) => change({ asr_model: path })}
                            />
                            <PathField
                                purpose="model"
                                device={device}
                                label="VAD model (optional)"
                                value={config.vad_model}
                                onChange={(path) => change({ vad_model: path })}
                            />
                            <TextField
                                select
                                label="Whisper device"
                                value={config.whisper_device}
                                onChange={(event) =>
                                    change({
                                        whisper_device: event.target
                                            .value as Device["config"]["whisper_device"],
                                    })
                                }
                                helperText="GPU or NPU recognition can run alongside a transcode. NPU requires an OpenVINO encoder."
                            >
                                <MenuItem value="cpu">CPU</MenuItem>
                                <MenuItem value="gpu" disabled={!info.whisper_gpu}>
                                    GPU
                                </MenuItem>
                                <MenuItem value="npu" disabled={!info.whisper_npu}>
                                    NPU
                                </MenuItem>
                            </TextField>
                        </>
                    )}
                    {plugins.length > 0 && (
                        <>
                            <Divider />
                            <Typography variant="h6">Local inference</Typography>
                            <TextField
                                select
                                label="LLM backend"
                                value={config.backend}
                                onChange={(e) => change({ backend: e.target.value, llm_model: "" })}
                            >
                                <MenuItem value="">None</MenuItem>
                                {config.backend && !plugins.includes(config.backend) && (
                                    <MenuItem disabled value={config.backend}>
                                        {config.backend} (missing)
                                    </MenuItem>
                                )}
                                {plugins.map((plugin) => (
                                    <MenuItem key={plugin} value={plugin}>
                                        {plugin}
                                    </MenuItem>
                                ))}
                            </TextField>
                            {config.backend && (
                                <PathField
                                    purpose="model"
                                    device={device}
                                    label="Local model path"
                                    value={config.llm_model}
                                    onChange={(path) => change({ llm_model: path })}
                                    allowFolder
                                />
                            )}
                        </>
                    )}
                    {(plugins.length > 0 || Object.keys(info.plugins).length > 0 || busy) && (
                        <Stack spacing={1.5}>
                            <Stack
                                direction="row"
                                sx={{ alignItems: "center", justifyContent: "space-between" }}
                            >
                                <Typography variant="subtitle1">LLM busy time</Typography>
                                {busy && (
                                    <Button size="small" onClick={() => change({ llm_busy: null })}>
                                        Clear
                                    </Button>
                                )}
                            </Stack>
                            <Stack direction="row" spacing={2}>
                                {(["start", "end"] as const).map((field) => (
                                    <TextField
                                        key={field}
                                        fullWidth
                                        type="time"
                                        label={field === "start" ? "Start" : "End"}
                                        slotProps={{ inputLabel: { shrink: true } }}
                                        value={busy?.[field] ?? ""}
                                        onChange={(event) => {
                                            const next = {
                                                ...(busy ?? { start: "", end: "", zone }),
                                                [field]: event.target.value,
                                            };
                                            change({ llm_busy: next.start || next.end ? next : null });
                                        }}
                                    />
                                ))}
                            </Stack>
                            <Typography variant="body2" color="text.secondary">
                                Blocks new model loads every day ({zone}). An earlier end time means the next
                                day. Loaded models keep translating until the queue is empty.
                            </Typography>
                            {invalidBusy && (
                                <Typography variant="body2" color="error">
                                    Choose two different times or clear both.
                                </Typography>
                            )}
                        </Stack>
                    )}
                    <Divider />
                    <Typography variant="h6">Prefix replacement</Typography>
                    <Typography color="text.secondary" variant="body2">
                        Type a shared media path or choose a folder. For new or changed rules, the worker
                        writes a temporary file in each matching folder. The manager must verify and remove
                        every file within 3 seconds. Model paths stay local to the worker.
                    </Typography>
                    <PrefixRules
                        device={device}
                        mode={config.mode}
                        rules={config.rules}
                        empty={{ mode: "normal", find: "", replace: "" }}
                        onMode={(mode) => change({ mode })}
                        onRules={(rules) => change({ rules })}
                    />
                    {action.isError && (
                        <Alert severity="error" sx={{ overflowWrap: "anywhere" }}>
                            Could not save.{" "}
                            {errorData &&
                            typeof errorData === "object" &&
                            "detail" in errorData &&
                            typeof errorData.detail === "string"
                                ? errorData.detail
                                : "Check the paths, regular expressions and replacement groups."}
                        </Alert>
                    )}
                </Stack>
            </DialogContent>
            <DialogActions sx={{ flexWrap: "wrap", rowGap: 1 }}>
                <DeviceSettingsFiles
                    config={config}
                    disabled={action.isPending || rename.isPending}
                    onImport={(draft) => {
                        action.reset();
                        setConfig(draft);
                    }}
                />
                <Button variant="outlined" color="error" disabled={action.isPending} onClick={onClose}>
                    Cancel
                </Button>
                <Button
                    variant="contained"
                    color="primary"
                    loading={action.isPending}
                    disabled={!!invalidBusy || config.rules.some((r) => !r.find)}
                    onClick={() =>
                        action.mutate(
                            { path: "devices/" + device.id, method: "put", json: config },
                            { onSuccess: onClose },
                        )
                    }
                >
                    {device.setup_pending ? "Save and start" : "Save"}
                </Button>
            </DialogActions>
        </Dialog>
    );
}

type PairingStatus = { status: "waiting" | "inactive" } | { status: "paired"; device: Device };

function validAddress(host: string) {
    if (host.includes(":")) {
        return /^[a-f\d:.]+$/i.test(host) && URL.canParse(`http://[${host}]`);
    }
    return host
        .replace(/\.$/, "")
        .split(".")
        .every((label) => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(label));
}

function PairingDialog({
    invite,
    onClose,
    onPaired,
}: {
    invite: Invitation;
    onClose: () => void;
    onPaired: (device: Device) => void;
}) {
    const [address, setAddress] = useState(() => window.location.hostname.replace(/^\[|\]$/g, ""));
    const client = useQueryClient();
    const action = useFleetAction();
    const path = "devices/pair/" + invite.id;
    const { data, isError } = useQuery({
        queryKey: [path],
        queryFn: ({ signal }) => api.post(path, { signal, timeout: 3000 }).json<PairingStatus>(),
        refetchInterval: (query) =>
            !query.state.data || query.state.data.status === "waiting" ? 1000 : false,
        refetchIntervalInBackground: true,
        retry: false,
        gcTime: 0,
    });

    useEffect(() => {
        if (data?.status === "paired") {
            onPaired(data.device);
            void client.invalidateQueries({ queryKey: ["devices"] });
        }
    }, [client, data, onPaired]);
    const inactive = data?.status === "inactive";
    const host = address.trim();
    const valid = validAddress(host);
    const token = valid && !inactive ? `${invite.code}@${host}` : "";
    const copy = async (text: string) => {
        try {
            await navigator.clipboard.writeText(text);
            pushMsg("Copied to clipboard", "success");
        } catch {
            pushError("Select the token and copy it manually.");
        }
    };
    const cancel = () => {
        action.mutate({ path, method: "delete" });
        onClose();
    };

    return (
        <ActionDialog open fullWidth onClose={cancel}>
            <DialogTitle>Add device</DialogTitle>
            <DialogContent dividers>
                <Stack sx={{ gap: 2 }}>
                    <TextField
                        label="Manager address"
                        value={address}
                        error={!valid}
                        helperText={
                            !valid && "Enter a hostname or IP address without a scheme, port or path."
                        }
                        slotProps={{ htmlInput: { maxLength: 254 } }}
                        onChange={(event) => setAddress(event.target.value)}
                    />
                    <Alert severity="info" sx={{ "& .MuiAlert-message": { width: "100%" } }}>
                        Use an address the worker can reach. Run this command on the worker with the token
                        below.
                        <Box
                            component="pre"
                            sx={{
                                my: 1,
                                p: 1.5,
                                bgcolor: "action.hover",
                                borderRadius: 2,
                                whiteSpace: "pre-wrap",
                            }}
                        >
                            <code>svt-worker pair TOKEN</code>
                        </Box>
                        Keep this dialog open until the worker connects. For custom ports, append{" "}
                        <code>--port TLS,MTLS</code>.
                    </Alert>
                    <TextField
                        label="One-time pairing token"
                        value={token}
                        multiline
                        rows={4}
                        slotProps={{
                            input: { readOnly: true, sx: { fontFamily: "monospace", fontSize: 13 } },
                        }}
                        onFocus={(event) => event.target.select()}
                    />
                    <Button variant="contained" color="primary" disabled={!token} onClick={() => copy(token)}>
                        Copy token
                    </Button>
                    <Button
                        variant="contained"
                        color="primary"
                        data-dialog-confirm
                        disabled={!token}
                        onClick={() => copy(`svt-worker pair ${token}`)}
                    >
                        Copy command
                    </Button>
                    {inactive ? (
                        <Alert severity="warning">Pairing ended. Reopen Add device for a new token.</Alert>
                    ) : (
                        <Stack direction="row" sx={{ gap: 1.5, alignItems: "center" }} role="status">
                            <CircularProgress size={16} />
                            <Typography variant="body2">
                                {isError
                                    ? "Reconnecting to the manager…"
                                    : "Waiting for the worker to connect…"}
                            </Typography>
                        </Stack>
                    )}
                </Stack>
            </DialogContent>
            <DialogActions>
                <Button variant="outlined" color="error" onClick={cancel}>
                    Cancel
                </Button>
            </DialogActions>
        </ActionDialog>
    );
}

function DeviceTime({ seconds }: { seconds: number }) {
    return <span className="numeric">{new Date(seconds * 1000).toLocaleString()}</span>;
}

export default function Devices() {
    const pair = useMutation({
        mutationFn: () => api.post("devices/pair").json<Invitation>(),
        onError: (error) => pushError(error, "Create pairing token"),
        gcTime: 0,
    });
    const [editing, setEditing] = useState<FleetDevice | "new-virtual" | null>(null);
    const { data = [], isPending, isError } = useFleet<FleetDevice[]>("devices");
    const selected =
        editing && editing !== "new-virtual" ? (data.find((d) => d.id === editing.id) ?? editing) : null;
    const dismissed = useRef(new Set<string>());
    const closeEditor = () => {
        if (selected) dismissed.current.add(selected.id);
        setEditing(null);
    };
    // Also prompt for workers paired outside this tab, including first-run AIO enrollment.
    useEffect(() => {
        if (editing || pair.data || pair.isPending) return;
        const pending = data.find(
            (d) => !d.virtual && d.setup_pending && d.online && !dismissed.current.has(d.id),
        );
        if (pending) setEditing(pending);
    }, [data, editing, pair.data, pair.isPending]);
    const action = useFleetAction();
    return (
        <Stack sx={{ gap: islandGap }}>
            <SettingTitleFrame title="Device">
                <IconMenu
                    label="Add device"
                    moreLabel="More device options"
                    icon={<Add />}
                    disabled={pair.isPending}
                    onDefault={() => pair.mutate()}
                >
                    <MenuItem onClick={() => pair.mutate()}>
                        <ListItemIcon>
                            <Computer fontSize="small" />
                        </ListItemIcon>
                        Pair a device
                    </MenuItem>
                    <MenuItem onClick={() => setEditing("new-virtual")}>
                        <ListItemIcon>
                            <Cloud fontSize="small" />
                        </ListItemIcon>
                        Add virtual device
                    </MenuItem>
                </IconMenu>
            </SettingTitleFrame>
            {isPending ? (
                <CircularProgress aria-label="Loading devices" />
            ) : isError ? (
                <Alert severity="error">Could not load devices.</Alert>
            ) : (
                !data.length && (
                    <Paper className="island" sx={{ p: 4 }}>
                        Pair a worker for shared media or add a virtual device for API translation.
                    </Paper>
                )
            )}
            <Box
                sx={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fill,minmax(min(100%,340px),1fr))",
                    gap: islandGap,
                }}
            >
                {data.map((device) => (
                    <Paper
                        className="island"
                        sx={{ p: 3, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}
                        key={device.id}
                    >
                        <Stack
                            direction="row"
                            sx={{ alignItems: "center", justifyContent: "space-between", gap: 1 }}
                        >
                            <Typography variant="h6" noWrap sx={{ fontWeight: 650 }}>
                                {deviceName(device)}
                            </Typography>
                            {!device.online ? (
                                <Chip size="small" color="warning" label="Offline" />
                            ) : device.draining ? (
                                <Chip size="small" color="warning" label="Finishing current work" />
                            ) : !device.virtual && device.setup_pending ? (
                                <Chip size="small" color="warning" label="Setup required" />
                            ) : !device.paused &&
                              device.deadline !== null &&
                              device.deadline <= Date.now() / 1000 ? (
                                <Chip size="small" color="warning" label="Pausing after current work" />
                            ) : (
                                <Chip
                                    size="small"
                                    color={device.paused ? "warning" : "success"}
                                    label={
                                        device.paused
                                            ? !device.virtual && device.instant
                                                ? "Suspended"
                                                : "Paused for new work"
                                            : device.virtual
                                              ? "Configured"
                                              : "Online"
                                    }
                                />
                            )}
                        </Stack>
                        {device.virtual ? (
                            <Stack sx={{ gap: 1.5, alignItems: "flex-start", overflowWrap: "anywhere" }}>
                                <Abilities device={device} />
                                <Typography variant="body2">{device.config.model}</Typography>
                                <Typography variant="body2" color="text.secondary">
                                    {device.config.base_url}
                                </Typography>
                            </Stack>
                        ) : (
                            <>
                                <Typography variant="body2" color="text.secondary">
                                    {device.inventory.cpu} · {gib(device.inventory.memory)}
                                </Typography>
                                <Abilities device={device} />
                                {device.llm_load_blocked && (
                                    <Typography variant="body2" color="warning.main">
                                        {device.llm_paused_until ? (
                                            <>
                                                LLM loads paused until{" "}
                                                <DeviceTime seconds={device.llm_paused_until} />
                                            </>
                                        ) : (
                                            "LLM busy time · No new model loads"
                                        )}
                                    </Typography>
                                )}
                                <Typography variant="body2" color="text.secondary">
                                    Last contact:{" "}
                                    {device.last_contact ? (
                                        <DeviceTime seconds={device.last_contact} />
                                    ) : (
                                        "Never"
                                    )}
                                    <br />
                                    Certificate {device.expired ? "expired" : "expires"}:{" "}
                                    <DeviceTime seconds={device.expires} />
                                </Typography>
                            </>
                        )}
                        {!device.virtual && device.confirmation_required && (
                            <Alert
                                severity="warning"
                                action={
                                    <Button
                                        variant="contained"
                                        color="primary"
                                        size="small"
                                        disabled={action.isPending}
                                        onClick={() =>
                                            action.mutate({ path: `devices/${device.id}/confirm` })
                                        }
                                    >
                                        Confirm
                                    </Button>
                                }
                            >
                                This worker is requesting a new certificate. Confirm only if you recognize it.
                            </Alert>
                        )}
                        {!device.virtual && device.online && <Load device={device} />}
                        <DeviceActions device={device} onSettings={() => setEditing(device)} />
                    </Paper>
                ))}
            </Box>
            {editing === "new-virtual" && <VirtualDeviceDialog onClose={closeEditor} />}
            {selected?.virtual && <VirtualDeviceDialog device={selected} onClose={closeEditor} />}
            {selected && !selected.virtual && (
                <Editor key={selected.id} device={selected} onClose={closeEditor} />
            )}
            {pair.data && (
                <PairingDialog
                    invite={pair.data}
                    onClose={pair.reset}
                    onPaired={(device) => {
                        pair.reset();
                        setEditing(device);
                    }}
                />
            )}
        </Stack>
    );
}
