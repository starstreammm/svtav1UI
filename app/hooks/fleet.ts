import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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
    llm_paused_until: number | null;
    llm_busy_date: string | null;
    llm_busy_skipped: boolean;
    llm_load_blocked: boolean;
    setup_pending: boolean;
    instant: boolean;
    draining: boolean;
    paused: boolean;
    deadline: number | null;
    background: boolean;
    can_stop: boolean;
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
        llm_busy: { start: string; end: string; zone: string } | null;
        asr_model: string;
        vad_model: string;
        whisper_device: "cpu" | "gpu" | "npu";
    };
}

export interface VirtualDevice {
    id: string;
    virtual: true;
    online: boolean;
    draining: boolean;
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
        refetchInterval: path === "dashboard" ? 833 : 3000,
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

export function gib(bytes: number) {
    return (bytes / 2 ** 30).toFixed(1) + " GiB";
}
