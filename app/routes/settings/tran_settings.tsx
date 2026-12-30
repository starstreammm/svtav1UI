import { Stack } from "@mui/material";
import { islandGap } from "~/theme";
import { SettingSection, SettingsStatus, SettingTitleFrame } from "~/components/settings/frame";
import { PhotoSettings, VideoSettings } from "~/components/settings/transcode";
import { useSettings } from "~/hooks/settings";
import { defaultTranConfig } from "./default";

export default function TranscodeSettingPage() {
    const { config, update, isError } = useSettings("transcode");

    if (!config) {
        return <SettingsStatus name="Transcode" isError={isError} />;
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
