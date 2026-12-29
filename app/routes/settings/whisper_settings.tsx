import { Box, Stack, Tooltip, Typography, Switch } from "@mui/material";
import AdjustRoundedIcon from "@mui/icons-material/AdjustRounded";

import { useFunctionHealth } from "~/hooks/health";
import { SettingItemFrame, SettingSection, SettingTitleFrame } from "~/routes/settings/components/frame";
import { islandGap } from "~/theme";
import { SettingSlider } from "~/routes/settings/components/slider";
import { useSettings } from "./function";
import { defaultWhisperConfig } from "./default";

export default function WhisperSettingPage() {
    const { config, update, isError } = useSettings("translator");
    const { whisper } = useFunctionHealth();
    if (!config) {
        return <Typography>{isError ? "Translator settings unavailable." : "Loading settings…"}</Typography>;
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
                <SettingItemFrame title="Temperature" desc="The temperature for voice activity detection.">
                    <SettingSlider
                        value={config.voice_temperature}
                        onChange={(v) => {
                            update({ ...config, voice_temperature: v });
                        }}
                        min={0.0}
                        max={1.0}
                        step={0.01}
                        field={true}
                    />
                </SettingItemFrame>
                <SettingItemFrame
                    title="Max Length of Segment"
                    desc="The maximum length of each audio segment (in Characters)."
                >
                    <SettingSlider
                        value={config.max_length_segment}
                        onChange={(v) => {
                            update({ ...config, max_length_segment: v });
                        }}
                        min={10}
                        max={100}
                        step={1}
                        field={true}
                    />
                </SettingItemFrame>
                <SettingItemFrame
                    title="No Speech Threshold"
                    desc="The threshold for detecting no speech in an audio segment."
                >
                    <SettingSlider
                        value={config.no_speech_threshold}
                        onChange={(v) => {
                            update({ ...config, no_speech_threshold: v });
                        }}
                        min={0.0}
                        max={1.0}
                        step={0.01}
                        field={true}
                    />
                </SettingItemFrame>
                <SettingItemFrame
                    title="Entropy Threshold"
                    desc="The threshold for entropy in an audio segment."
                >
                    <SettingSlider
                        value={config.entropy_thold}
                        onChange={(v) => {
                            update({ ...config, entropy_thold: v });
                        }}
                        min={0.0}
                        max={8.0}
                        step={0.1}
                        field={true}
                    />
                </SettingItemFrame>
                <SettingItemFrame
                    title="Log Probability Threshold"
                    desc="The threshold for log probability in an audio segment."
                >
                    <SettingSlider
                        value={config.logprob_thold}
                        onChange={(v) => {
                            update({ ...config, logprob_thold: v });
                        }}
                        min={-8.0}
                        max={0.0}
                        step={0.1}
                        field={true}
                    />
                </SettingItemFrame>
                <SettingItemFrame title="Max Context" desc="The maximum context length for the model.">
                    <SettingSlider
                        value={config.max_context}
                        onChange={(v) => {
                            update({ ...config, max_context: v });
                        }}
                        min={-1}
                        max={5120}
                        step={1}
                        field={true}
                    />
                </SettingItemFrame>
                <SettingItemFrame
                    title="Suppress NST"
                    desc="Enable or disable suppression of non-speech tokens."
                >
                    <Switch
                        checked={config.suppress_nst}
                        onChange={(e) => {
                            update({ ...config, suppress_nst: e.target.checked });
                        }}
                    />
                </SettingItemFrame>
                <SettingItemFrame title="No Fallback" desc="Enable or disable fallback to other models.">
                    <Switch
                        checked={config.no_fallback}
                        onChange={(e) => {
                            update({ ...config, no_fallback: e.target.checked });
                        }}
                    />
                </SettingItemFrame>
            </SettingSection>
            <SettingSection title="Voice Activity Detection (VAD)">
                <SettingItemFrame
                    title="Voice Speech Duration (s)"
                    desc="The maximum duration of speech segments to be considered as a single voice segment."
                >
                    <SettingSlider
                        value={config.voice_speech_duration}
                        onChange={(v) => {
                            update({ ...config, voice_speech_duration: v });
                        }}
                        min={0}
                        max={300}
                        step={1}
                        field={true}
                    />
                </SettingItemFrame>
                <SettingItemFrame
                    title="Voice Minimum Silence Duration (ms)"
                    desc="The minimum duration of silence to be considered as a single voice segment."
                >
                    <SettingSlider
                        value={config.voice_minimum_silence_duration}
                        onChange={(v) => {
                            update({ ...config, voice_minimum_silence_duration: v });
                        }}
                        min={0}
                        max={1000}
                        step={1}
                        field={true}
                    />
                </SettingItemFrame>
                <SettingItemFrame title="Voice Threshold" desc="The threshold for voice activity detection.">
                    <SettingSlider
                        value={config.voice_threshold}
                        onChange={(v) => {
                            update({ ...config, voice_threshold: v });
                        }}
                        min={0.0}
                        max={1.0}
                        step={0.01}
                        field={true}
                    />
                </SettingItemFrame>
            </SettingSection>
        </Stack>
    );
}
