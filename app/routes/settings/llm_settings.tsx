import {
    Box,
    Divider,
    Tooltip,
    Typography,
    Select,
    MenuItem,
    FormControl,
    InputLabel,
    TextField,
} from '@mui/material';
import { useState } from "react";
import AdjustRoundedIcon from '@mui/icons-material/AdjustRounded';

import { useFunctionHealth } from "~/hooks/health";
import { SettingItemFrame, SettingTitleFrame } from "~/routes/settings/components/frame";
import { SettingSlider } from "~/routes/settings/components/slider";
import PathSelector from "~/components/pathselector";
import { useTranslatorSettings } from "./function";
import { defaultLLMConfig } from "./default";

function OpenAIConnectionFields({ value, onSave }: { value: string, onSave: (value: string) => void }) {
    const [draft, setDraft] = useState(() => value.split(";").map(part => part.trim()));
    return (
        <Box
            sx={{ display: "flex", gap: 3 }}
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
    const { config, update, isError } = useTranslatorSettings();
    const { translator } = useFunctionHealth();
    if (!config) {
        return <Typography>{isError ? "Translator settings unavailable." : "Loading settings…"}</Typography>;
    }

    return (
        <Box sx={{ display: "flex", flexDirection: "column", width: "100%", px: 3 }}>
            {!embedded &&
                <>
                    <SettingTitleFrame title="LLM Settings" reset={() => update({ ...config, ...defaultLLMConfig })}>
                        <Tooltip title={translator ?? "Whisper and LLM are ready"} placement="top">
                            <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                                <AdjustRoundedIcon sx={{ color: translator === null ? "success.main" : "error.main" }} />
                                <Typography variant="body1">
                                    {translator ?? "Ready"}
                                </Typography>
                            </Box>
                        </Tooltip>
                    </SettingTitleFrame>
                    <Divider />
                </>
            }
            <SettingItemFrame title="LLM Type">
                <FormControl>
                    <InputLabel>LLM Type</InputLabel>
                    <Select
                        value={config.llm_type}
                        label="LLM Type"
                        onChange={(e) => update({ ...config, llm_key: null, llm_type: e.target.value as "openai-api" | "llama.cpp" | "mlx" })}
                        sx={{ width: 188 }}
                    >
                        <MenuItem value={"openai-api"}>OpenAI API</MenuItem>
                        <MenuItem value={"llama.cpp"}>Llama.cpp</MenuItem>
                        <MenuItem value={"mlx"}>MLX</MenuItem>
                    </Select>
                </FormControl>
            </SettingItemFrame>
            <SettingItemFrame title={config.llm_type === "openai-api" ? "OpenAI API Key" : "Model Path"}>
                {config.llm_type === "openai-api"
                    ?
                    <OpenAIConnectionFields
                        key={config.llm_key ?? ""}
                        value={config.llm_key ?? ""}
                        onSave={value => update({ ...config, llm_key: value })}
                    />
                    :
                    <Box sx={{ width: 513 }}>
                        <PathSelector
                            label="Model Path"
                            value={config.llm_key}
                            onClose={(value) => update({ ...config, llm_key: value })}
                            onEnter={(value) => update({ ...config, llm_key: value })}
                            type={config.llm_type === "llama.cpp" ? "file" : "dir"}
                            filter="model"
                        />
                    </Box>
                }
            </SettingItemFrame>
            {config.llm_type === "openai-api" &&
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
            }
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
            <SettingItemFrame title="Prompt" desc="Prompt at the start of the conversation, used to guide the model's behavior. Don't modify this unless you know what you're doing.">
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
        </Box>
    );
}


export default function LLMSettingsPage() {
    return <LLMSettingPage />;
}