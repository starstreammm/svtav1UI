import { Box, Stack, Typography, Select, MenuItem, TextField } from "@mui/material";
import { useState } from "react";
import AdjustRoundedIcon from "@mui/icons-material/AdjustRounded";

import { type LLMWorker, useHealthQuery } from "~/hooks/health";
import { SettingItemFrame, SettingSection, SettingTitleFrame } from "~/routes/settings/components/frame";
import { islandGap } from "~/theme";
import { SettingSlider } from "~/routes/settings/components/slider";
import { useSettings } from "./function";
import { defaultLLMConfig } from "./default";

export function LLMWorkerSelector({
    title,
    desc,
    workers,
    worker,
    disabled,
    onChange,
}: {
    title: string;
    desc?: string;
    workers: LLMWorker[];
    worker?: LLMWorker;
    disabled?: boolean;
    onChange: (id: string) => void;
}) {
    return (
        <>
            <SettingItemFrame title={title} desc={desc}>
                <Select
                    inputProps={{ "aria-label": title }}
                    value={worker?.id ?? ""}
                    displayEmpty
                    renderValue={
                        worker ? undefined : () => (workers.length ? "Choose a worker" : "No workers")
                    }
                    disabled={disabled || !workers.length}
                    onChange={(event) => onChange(event.target.value)}
                    sx={{ minWidth: 188, maxWidth: "100%" }}
                >
                    {workers.map((item) => (
                        <MenuItem key={item.id} value={item.id}>
                            {item.name} · {item.virtual ? "API" : "Local"} · {item.model}
                            {!item.online ? " (offline)" : item.paused ? " (paused)" : ""}
                        </MenuItem>
                    ))}
                </Select>
            </SettingItemFrame>
            {worker && (worker.paused || !worker.online) && (
                <Typography variant="body2" color="text.secondary">
                    Tasks will wait until this worker is online and resumed.
                </Typography>
            )}
        </>
    );
}

function OpenAIConnectionFields({ value, onSave }: { value: string; onSave: (value: string) => void }) {
    const [draft, setDraft] = useState(() => value.split(";").map((part) => part.trim()));
    return (
        <Box
            sx={{ display: "flex", gap: 3, flexWrap: "wrap" }}
            onBlur={(event) => {
                if (event.currentTarget.contains(event.relatedTarget)) return;
                const connection = draft.join(";");
                if (connection !== value) onSave(connection);
            }}
        >
            {["Base URL", "API Key", "Model"].map((label, index) => (
                <TextField
                    key={label}
                    label={label}
                    type={label === "API Key" ? "password" : "text"}
                    value={draft[index] ?? ""}
                    onChange={(event) => {
                        const next = [...draft];
                        next[index] = event.target.value;
                        setDraft(next);
                    }}
                    onKeyDown={(event) => {
                        if (event.key === "Enter") {
                            event.preventDefault();
                            event.stopPropagation();
                            (event.target as HTMLInputElement).blur();
                        }
                    }}
                    sx={{ width: 188 }}
                />
            ))}
        </Box>
    );
}

export function LLMSettingPage({ embedded = false }: { embedded?: boolean }) {
    const { config, update, isError } = useSettings("translator");
    const { data: health } = useHealthQuery(false);
    if (!config) {
        return <Typography>{isError ? "Translator settings unavailable." : "Loading settings…"}</Typography>;
    }

    const fields = (
        <>
            <SettingItemFrame title="Max Tokens">
                <SettingSlider
                    value={config.max_tokens}
                    min={500}
                    max={32000}
                    step={100}
                    onChange={(value) => update({ ...config, max_tokens: value })}
                    field={true}
                />
            </SettingItemFrame>
            <SettingItemFrame title="Max Input Length (in Characters)">
                <SettingSlider
                    value={config.max_input}
                    min={30}
                    max={8000}
                    step={10}
                    onChange={(value) => update({ ...config, max_input: value })}
                    field={true}
                />
            </SettingItemFrame>
            <SettingItemFrame title="Temperature">
                <SettingSlider
                    value={config.temperature}
                    min={0.0}
                    max={2.0}
                    step={0.01}
                    onChange={(value) => update({ ...config, temperature: value })}
                    field={true}
                />
            </SettingItemFrame>
            <SettingItemFrame
                title="Prompt"
                desc="Prompt at the start of the conversation, used to guide the model's behavior. Don't modify this unless you know what you're doing."
            >
                <TextField
                    disabled={embedded}
                    multiline
                    value={JSON.stringify(config.prompt, null, 4)}
                    onChange={(e) => {
                        try {
                            const parsed = JSON.parse(e.target.value);
                            if (Array.isArray(parsed)) {
                                update({ ...config, prompt: parsed });
                            }
                        } catch (error) {
                            // Invalid JSON, do nothing
                        }
                    }}
                    sx={{ width: "83%" }}
                />
            </SettingItemFrame>
        </>
    );
    if (embedded) return fields;

    const workers = health?.llm_workers ?? [];
    const worker =
        workers.find((item) => item.id === config.default_worker_id) ??
        workers.find((item) => item.id === health?.llm_default);
    const error = health?.functions.translator;
    const online = workers.some((item) => item.online);
    const status = error ?? (online ? "Ready" : "All LLM workers offline");
    return (
        <Stack sx={{ gap: islandGap }}>
            <SettingTitleFrame title="Translation" reset={() => update({ ...config, ...defaultLLMConfig })}>
                {health && (
                    <Box role="status" sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                        <AdjustRoundedIcon
                            sx={{ color: error ? "error.main" : online ? "success.main" : "text.secondary" }}
                        />
                        <Typography variant="body1">{status}</Typography>
                    </Box>
                )}
            </SettingTitleFrame>
            <SettingSection>
                <LLMWorkerSelector
                    title="Default worker"
                    desc="Used for new translations and translations after transcription."
                    workers={workers}
                    worker={worker}
                    onChange={(id) => update({ ...config, default_worker_id: id })}
                />
                {worker?.id === "manager" && (
                    <SettingItemFrame title="Manager API connection">
                        <OpenAIConnectionFields
                            key={config.llm_key ?? ""}
                            value={config.llm_key ?? ""}
                            onSave={(value) => update({ ...config, llm_key: value })}
                        />
                    </SettingItemFrame>
                )}
                {fields}
            </SettingSection>
        </Stack>
    );
}

export default function LLMSettingsPage() {
    return <LLMSettingPage />;
}
