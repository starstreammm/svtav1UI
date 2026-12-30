import { TextField } from "@mui/material";
import type { TranslatorSettings } from "~/models/settings";
import { SettingItemFrame } from "./frame";
import { SettingSlider } from "./slider";

export default function TranslationFields({
    config,
    update,
    embedded = false,
}: {
    config: TranslatorSettings;
    update: (settings: TranslatorSettings) => void;
    embedded?: boolean;
}) {
    return (
        <>
            <SettingSlider
                title="Max Tokens"
                value={config.max_tokens}
                min={500}
                max={32000}
                step={100}
                onChange={(value) => update({ ...config, max_tokens: value })}
            />
            <SettingSlider
                title="Max Input Length (in Characters)"
                value={config.max_input}
                min={30}
                max={8000}
                step={10}
                onChange={(value) => update({ ...config, max_input: value })}
            />
            <SettingSlider
                title="Temperature"
                value={config.temperature}
                min={0.0}
                max={2.0}
                step={0.01}
                onChange={(value) => update({ ...config, temperature: value })}
            />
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
                        } catch {
                            // Invalid JSON, do nothing
                        }
                    }}
                    sx={{ width: "83%" }}
                />
            </SettingItemFrame>
        </>
    );
}
