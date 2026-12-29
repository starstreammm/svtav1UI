import { Stack, Typography } from "@mui/material";
import { islandGap } from "~/theme";
import { SettingSection, SettingTitleFrame } from "./components/frame";
import { PhotoSettings, VideoSettings } from "./components/transcode";
import { useSettings } from "./function";
import { defaultTranConfig } from "./default";

export default function TranscodeSettingPage() {
    const { config, update, isError } = useSettings("transcode");

    if (!config) {
        return <Typography>{isError ? "Transcode settings unavailable." : "Loading settings…"}</Typography>;
    }

    return (
        <Stack sx={{ gap: islandGap }}>
            <SettingTitleFrame title="Transcoder" reset={() => update({ ...config, ...defaultTranConfig })} />
            <SettingSection title="Video">
                <VideoSettings settings={config} onChange={update} />
            </SettingSection>
            <SettingSection title="Photo">
                <PhotoSettings args={config} onChange={(args) => update({ ...config, ...args })} />
            </SettingSection>
        </Stack>
    );
}
