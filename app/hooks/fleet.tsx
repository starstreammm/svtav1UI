import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { IconButton, LinearProgress, MenuItem, Stack, Tooltip, Typography } from "@mui/material";
import Pause from "@mui/icons-material/PauseRounded";
import Play from "@mui/icons-material/PlayArrowRounded";
import IconMenu from "~/components/icon_menu";
import { api } from "./api";
import { pushError } from "~/components/error_popout";
import type { PrefixRule } from "~/models/settings";

interface Rule extends PrefixRule {
    replace: string;
}

export interface Device {
    id: string;
    virtual: false;
    local_llm: boolean;
    setup_pending: boolean;
    instant: boolean;
    paused: boolean;
    deadline: number | null;
    background: boolean;
    online: boolean;
    last_contact: number;
    expires: number;
    expired: boolean;
    confirmation_required: boolean;
    presence: { ffmpeg: boolean; whisper: boolean; llm: string[] } | null;
    cpu: number;
    memory: number;
    inventory: {
        name: string;
        os: string;
        cpu: string;
        cores: number;
        gpu: string;
        memory: number;
        memory_info: string;
        ffmpeg: boolean;
        whisper: boolean;
        whisper_gpu: boolean;
        whisper_npu: boolean;
        tools: Record<string, string>;
        plugins: Record<string, string>;
    };
    config: {
        alias: string;
        mode: "longest first" | "manual";
        rules: Rule[];
        backend: string;
        llm_model: string;
        asr_model: string;
        vad_model: string;
        whisper_device: "cpu" | "gpu" | "npu";
    };
}

export interface VirtualDevice {
    id: string;
    virtual: true;
    online: boolean;
    paused: boolean;
    deadline: number | null;
    offline: boolean;
    config: {
        alias: string;
        base_url: string;
        model: string;
    };
}

export type FleetDevice = Device | VirtualDevice;

export function deviceName(device: FleetDevice) {
    return device.virtual ? device.config.alias : device.config.alias || device.inventory.name;
}

export function useFleet<T>(path: string) {
    return useQuery({
        queryKey: [path],
        queryFn: ({ signal }) => api.get(path, { signal }).json<T>(),
        refetchInterval: 3000,
        retry: false,
    });
}

export function useFleetAction() {
    const client = useQueryClient();
    return useMutation({
        gcTime: 0,
        mutationFn: async ({
            path,
            method = "post",
            json,
        }: {
            path: string;
            method?: "post" | "put" | "delete";
            json?: unknown;
        }) => {
            await api[method](path, { json });
        },
        onSuccess: () =>
            Promise.all(
                ["devices", "dashboard", "health"].map((name) =>
                    client.invalidateQueries({ queryKey: [name] }),
                ),
            ),
        onError: (error) => pushError(error, "Manager"),
    });
}

export function PauseButton({ device }: { device: FleetDevice }) {
    const action = useFleetAction();
    const change = (mode: "instant" | "drain") => {
        action.mutate({ path: `devices/${device.id}/pause?paused=${!device.paused}&mode=${mode}` });
    };
    if (device.paused) {
        const setup = !device.virtual && device.setup_pending;
        const label = setup ? "Save initial settings to resume" : "Resume";
        return (
            <Tooltip title={label}>
                <span>
                    <IconButton
                        aria-label={label}
                        disabled={setup || action.isPending}
                        onClick={() => change("drain")}
                    >
                        <Play />
                    </IconButton>
                </span>
            </Tooltip>
        );
    }
    const drainOnly = device.virtual || device.local_llm;
    return (
        <IconMenu
            label="Pause"
            icon={<Pause />}
            disabled={action.isPending}
            onDefault={() => {
                if (!drainOnly) change("instant");
            }}
        >
            <MenuItem disabled={drainOnly} onClick={() => change("instant")}>
                Pause now
            </MenuItem>
            <MenuItem onClick={() => change("drain")}>Pause after current work</MenuItem>
        </IconMenu>
    );
}

export function gib(bytes: number) {
    return (bytes / 2 ** 30).toFixed(1) + " GiB";
}

export function Load({ device }: { device: Device }) {
    return (
        <Stack spacing={1.25}>
            {[
                ["CPU", device.cpu, `${Math.round(device.cpu)}%`],
                [
                    "Memory",
                    (100 * device.memory) / device.inventory.memory,
                    `${gib(device.memory)} / ${gib(device.inventory.memory)}`,
                ],
            ].map(([label, value, display]) => (
                <div key={label}>
                    <Stack direction="row" sx={{ justifyContent: "space-between", mb: 0.6 }}>
                        <Typography variant="body2" color="text.secondary">
                            {label}
                        </Typography>
                        <Typography variant="body2">{display}</Typography>
                    </Stack>
                    <LinearProgress
                        aria-label={String(label)}
                        variant="determinate"
                        value={Math.min(100, Number(value))}
                        color={label === "CPU" ? "primary" : "secondary"}
                    />
                </div>
            ))}
        </Stack>
    );
}
