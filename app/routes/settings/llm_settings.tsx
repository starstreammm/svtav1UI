import { Box, Stack, Typography, TextField } from "@mui/material";
import { useState } from "react";
import AdjustRoundedIcon from "@mui/icons-material/AdjustRounded";

import { useHealthQuery } from "~/hooks/health";
import WorkerSelector from "~/components/worker_selector";
import {
    SettingItemFrame,
    SettingSection,
    SettingsStatus,
    SettingTitleFrame,
} from "~/components/settings/frame";
import { islandGap } from "~/theme";
import TranslationFields from "~/components/settings/translation";
import { useSettings } from "~/hooks/settings";
import { defaultLLMConfig } from "./default";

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

export default function LLMSettingsPage() {
    const { config, update, isError } = useSettings("translator");
    const { data: health } = useHealthQuery(false);
    if (!config) {
        return <SettingsStatus name="Translator" isError={isError} />;
    }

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
                <WorkerSelector
                    kind="llm"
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
                <TranslationFields config={config} update={update} />
            </SettingSection>
        </Stack>
    );
}
