import { Button, Stack } from "@mui/material";
import Upload from "@mui/icons-material/FileUploadOutlined";
import Download from "@mui/icons-material/FileDownloadOutlined";
import { useRef } from "react";
import type { Device, VirtualDevice } from "~/hooks/fleet";
import { pushError, pushMsg } from "./error_popout";

type Config = Device["config"] | VirtualDevice["config"];

export function validProviderUrl(value: string) {
    const url = URL.canParse(value) ? new URL(value) : null;
    return (
        !!url &&
        ["http:", "https:"].includes(url.protocol) &&
        !url.username &&
        !url.password &&
        !url.search &&
        !url.hash
    );
}

function matchesConfig<T extends Config>(value: unknown, config: T): value is T {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    const fields = Object.keys(config);
    const data = value as Record<string, unknown>;
    if (Object.keys(data).length !== fields.length) return false;
    if (
        !fields.every((field) => field === "rules" || field === "llm_busy" || typeof data[field] === "string")
    )
        return false;
    if ("base_url" in config) {
        return (
            typeof data.base_url === "string" &&
            validProviderUrl(data.base_url) &&
            !!String(data.alias).trim() &&
            !!String(data.model).trim()
        );
    }
    if (data.llm_busy !== null) {
        const busy = data.llm_busy;
        if (!busy || typeof busy !== "object" || Object.keys(busy).length !== 3) return false;
        const { start, end, zone } = busy as Record<string, unknown>;
        const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
        if (typeof start !== "string" || !clock.test(start)) return false;
        if (typeof end !== "string" || !clock.test(end) || start === end) return false;
        if (typeof zone !== "string" || !zone.trim()) return false;
    }
    return (
        (data.mode === "longest first" || data.mode === "manual") &&
        (data.whisper_device === "cpu" || data.whisper_device === "gpu" || data.whisper_device === "npu") &&
        Array.isArray(data.rules) &&
        data.rules.every(
            (rule) =>
                rule &&
                Object.keys(rule).length === 3 &&
                (rule.mode === "normal" || rule.mode === "regular") &&
                typeof rule.find === "string" &&
                rule.find.length > 0 &&
                rule.find.length <= 1024 &&
                typeof rule.replace === "string",
        )
    );
}

export default function DeviceSettingsFiles<T extends Config>({
    config,
    disabled,
    onImport,
}: {
    config: T;
    disabled: boolean;
    onImport: (config: T) => void;
}) {
    const input = useRef<HTMLInputElement>(null);
    const download = () => {
        const blob = new Blob([JSON.stringify(config, null, 4)], { type: "application/json" });
        const link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = (config.alias || "device").replace(/[\\/:*?"<>|]/g, "_") + "-settings.json";
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    };
    const load = async (file: File) => {
        if (!file.name.toLowerCase().endsWith(".json")) return pushError("Choose a .json file.");
        try {
            const data: unknown = JSON.parse(await file.text());
            // Settings exported before daily load windows have no llm_busy field.
            if ("llm_busy" in config && data && typeof data === "object" && !("llm_busy" in data)) {
                Object.assign(data, { llm_busy: null });
            }
            if (!matchesConfig(data, config)) {
                pushError("This file does not contain valid settings for this device type.");
                return;
            }
            onImport(data);
            pushMsg("Settings imported. Review and save to apply them.", "success");
        } catch (error) {
            pushError(error, "Could not read device settings");
        }
    };
    return (
        <Stack direction="row" sx={{ mr: "auto", gap: 1 }}>
            <input
                ref={input}
                hidden
                type="file"
                accept=".json"
                onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (file) void load(file);
                }}
            />
            <Button
                color="inherit"
                disabled={disabled}
                startIcon={<Upload />}
                onClick={() => input.current?.click()}
            >
                Import
            </Button>
            <Button
                color="inherit"
                disabled={disabled || !matchesConfig(config, config)}
                startIcon={<Download />}
                onClick={download}
            >
                Export
            </Button>
        </Stack>
    );
}
