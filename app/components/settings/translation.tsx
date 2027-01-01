import {
    Button,
    DialogActions,
    DialogContent,
    DialogContentText,
    DialogTitle,
    TextField,
} from "@mui/material";
import { useState } from "react";
import Dialog from "~/components/action_dialog";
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
    const [warned, setWarned] = useState(false);
    const [pendingPrompt, setPendingPrompt] = useState<string | null>(null);
    const [invalidDraft, setInvalidDraft] = useState<string | null>(null);

    function changePrompt(value: string) {
        let prompt;
        try {
            prompt = JSON.parse(value);
        } catch {
            setInvalidDraft(value);
            return;
        }
        if (!Array.isArray(prompt)) {
            setInvalidDraft(value);
            return;
        }
        setInvalidDraft(null);
        update({ ...config, prompt });
    }

    const dismissWarning = () => setPendingPrompt(null);

    return (
        <>
            <SettingSlider
                title="Max tokens"
                value={config.max_tokens}
                min={500}
                max={32000}
                step={100}
                onChange={(value) => update({ ...config, max_tokens: value })}
            />
            <SettingSlider
                title="Max input length (in characters)"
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
                    value={invalidDraft ?? JSON.stringify(config.prompt, null, 4)}
                    error={invalidDraft !== null}
                    helperText={invalidDraft !== null && "Enter a JSON array. Changes haven’t been saved."}
                    onBlur={() => setInvalidDraft(null)}
                    onChange={(event) => {
                        if (!warned) {
                            setWarned(true);
                            setPendingPrompt(event.target.value);
                        } else {
                            changePrompt(event.target.value);
                        }
                    }}
                    sx={{ width: "83%" }}
                />
            </SettingItemFrame>
            {pendingPrompt !== null && (
                <Dialog open onClose={dismissWarning} maxWidth="xs">
                    <DialogTitle>Change the translation prompt?</DialogTitle>
                    <DialogContent>
                        <DialogContentText>
                            If you’re not sure how the prompt works, leave it unchanged. Changing it can cause
                            the model to skip subtitles or return them in the wrong format.
                        </DialogContentText>
                    </DialogContent>
                    <DialogActions>
                        <Button autoFocus onClick={dismissWarning}>
                            Cancel
                        </Button>
                        <Button
                            variant="contained"
                            onClick={() => {
                                changePrompt(pendingPrompt);
                                dismissWarning();
                            }}
                        >
                            Continue editing
                        </Button>
                    </DialogActions>
                </Dialog>
            )}
        </>
    );
}
