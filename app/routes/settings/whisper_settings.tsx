import { Box, Stack, Tooltip, Typography } from "@mui/material";
import AdjustRoundedIcon from "@mui/icons-material/AdjustRounded";

import { useFunctionHealth } from "~/hooks/health";
import {
    SettingSwitch,
    SettingSection,
    SettingsStatus,
    SettingTitleFrame,
} from "~/components/settings/frame";
import { islandGap } from "~/theme";
import { SettingSlider } from "~/components/settings/slider";
import { useSettings } from "~/hooks/settings";
import { defaultWhisperConfig } from "./default";

export default function WhisperSettingPage() {
    const { config, update, isError } = useSettings("translator");
    const { whisper } = useFunctionHealth();
    if (!config) {
        return <SettingsStatus name="Translator" isError={isError} />;
    }

    return (
        <Stack sx={{ gap: islandGap }}>
            <SettingTitleFrame title="Whisper" reset={() => update({ ...config, ...defaultWhisperConfig })}>
                <Tooltip title={whisper ?? "Whisper is ready"} placement="top">
                    <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                        <AdjustRoundedIcon sx={{ color: whisper === null ? "success.main" : "error.main" }} />
                        <Typography variant="body1">{whisper ?? "Ready"}</Typography>
                    </Box>
                </Tooltip>
            </SettingTitleFrame>
            <SettingSection>
                <SettingSlider
                    title="Temperature"
                    desc="The temperature for voice activity detection."
                    value={config.voice_temperature}
                    onChange={(voice_temperature) => update({ ...config, voice_temperature })}
                    min={0.0}
                    max={1.0}
                    step={0.01}
                />
                <SettingSlider
                    title="Max Length of Segment"
                    desc="The maximum length of each audio segment (in Characters)."
                    value={config.max_length_segment}
                    onChange={(max_length_segment) => update({ ...config, max_length_segment })}
                    min={10}
                    max={100}
                />
                <SettingSlider
                    title="No Speech Threshold"
                    desc="The threshold for detecting no speech in an audio segment."
                    value={config.no_speech_threshold}
                    onChange={(no_speech_threshold) => update({ ...config, no_speech_threshold })}
                    min={0.0}
                    max={1.0}
                    step={0.01}
                />
                <SettingSlider
                    title="Entropy Threshold"
                    desc="The threshold for entropy in an audio segment."
                    value={config.entropy_thold}
                    onChange={(entropy_thold) => update({ ...config, entropy_thold })}
                    min={0.0}
                    max={8.0}
                    step={0.1}
                />
                <SettingSlider
                    title="Log Probability Threshold"
                    desc="The threshold for log probability in an audio segment."
                    value={config.logprob_thold}
                    onChange={(logprob_thold) => update({ ...config, logprob_thold })}
                    min={-8.0}
                    max={0.0}
                    step={0.1}
                />
                <SettingSlider
                    title="Max Context"
                    desc="The maximum context length for the model."
                    value={config.max_context}
                    onChange={(max_context) => update({ ...config, max_context })}
                    min={-1}
                    max={5120}
                />
                <SettingSwitch
                    title="Suppress NST"
                    desc="Enable or disable suppression of non-speech tokens."
                    checked={config.suppress_nst}
                    onChange={(suppress_nst) => update({ ...config, suppress_nst })}
                />
                <SettingSwitch
                    title="No Fallback"
                    desc="Enable or disable fallback to other models."
                    checked={config.no_fallback}
                    onChange={(no_fallback) => update({ ...config, no_fallback })}
                />
            </SettingSection>
            <SettingSection title="Voice Activity Detection (VAD)">
                <SettingSlider
                    title="Voice Speech Duration (s)"
                    desc="The maximum duration of speech segments to be considered as a single voice segment."
                    value={config.voice_speech_duration}
                    onChange={(voice_speech_duration) => update({ ...config, voice_speech_duration })}
                    min={0}
                    max={300}
                />
                <SettingSlider
                    title="Voice Minimum Silence Duration (ms)"
                    desc="The minimum duration of silence to be considered as a single voice segment."
                    value={config.voice_minimum_silence_duration}
                    onChange={(voice_minimum_silence_duration) =>
                        update({ ...config, voice_minimum_silence_duration })
                    }
                    min={0}
                    max={1000}
                />
                <SettingSlider
                    title="Voice Threshold"
                    desc="The threshold for voice activity detection."
                    value={config.voice_threshold}
                    onChange={(voice_threshold) => update({ ...config, voice_threshold })}
                    min={0.0}
                    max={1.0}
                    step={0.01}
                />
            </SettingSection>
        </Stack>
    );
}
