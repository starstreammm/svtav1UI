import { Box, Typography, Button, Switch, Collapse, Tooltip, ButtonBase } from "@mui/material";
import ExpandLessRoundedIcon from "@mui/icons-material/ExpandLessRounded";
import ExpandMoreRoundedIcon from "@mui/icons-material/ExpandMoreRounded";
import ReplayRoundedIcon from "@mui/icons-material/ReplayRounded";

import { useState, type SetStateAction, type Dispatch } from "react";

import type { TranscodeSettings } from "~/models/settings";
import type { VideoTranscodeArgs } from "~/models/task";
import type { VideoInsertConfig } from "../models";

import { SettingItemFrame } from "~/routes/settings/components/frame";
import {
    BitrateSetting,
    OutputPolicy,
    RetrySetting,
    VideoSettings,
} from "~/routes/settings/components/transcode";
import { useFunctionHealth } from "~/hooks/health";
import { NobarOverflow } from "~/components/frame";
import { RotateSelector, OrgLangSelector, DestLangSelector } from "~/components/select";
import { IslandHeader } from "../editor_layout";

export default function SettingsPanel({
    settings,
    setSettings,
    onReset,
    updateArgs,
    config,
    setConfig,
}: {
    settings: TranscodeSettings;
    setSettings: (settings: TranscodeSettings) => void;
    onReset: () => void;
    config: VideoInsertConfig;
    setConfig: Dispatch<SetStateAction<VideoInsertConfig>>;
    updateArgs: (update: (args: VideoTranscodeArgs) => VideoTranscodeArgs) => void;
}) {
    const [extend, setExtend] = useState(false);
    const health = useFunctionHealth();
    const subtitleLock = health.whisper;

    return (
        <Box sx={{ display: "flex", flexDirection: "column", width: "100%", height: "100%", gap: 1 }}>
            <IslandHeader title="Settings" divider>
                <Button variant="outlined" onClick={onReset} startIcon={<ReplayRoundedIcon />}>
                    Reset
                </Button>
            </IslandHeader>
            <NobarOverflow>
                <SettingItemFrame title="Priority" desc="Place the task at the front of the queue.">
                    <Switch
                        checked={config.priority}
                        onChange={(e) => setConfig({ ...config, priority: e.target.checked })}
                    />
                </SettingItemFrame>
                <OutputPolicy
                    settings={settings}
                    onChange={setSettings}
                    subtitleOnly={config.only_subtitle}
                />
                {!config.only_subtitle && (
                    <>
                        <SettingItemFrame title="Rotate" desc="Rotate the video by the specified degrees.">
                            <RotateSelector
                                value={config.rotate}
                                onChange={(value) => {
                                    updateArgs((args) =>
                                        args.rotate === config.rotate ? { ...args, rotate: value } : args,
                                    );
                                    setConfig({ ...config, rotate: value });
                                }}
                            />
                        </SettingItemFrame>
                        <BitrateSetting settings={settings} onChange={setSettings} stacked />
                        <RetrySetting settings={settings} onChange={setSettings} editor="video" />
                    </>
                )}
                <Tooltip title={subtitleLock ?? ""}>
                    <Box
                        sx={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            width: "100%",
                            mt: 3,
                        }}
                    >
                        <Typography variant="h6" sx={{ fontWeight: "bold" }}>
                            Generate Subtitles
                        </Typography>
                        <Switch
                            disabled={
                                config.subtitle === undefined ? subtitleLock !== null : health.video !== null
                            }
                            checked={config.subtitle !== undefined}
                            onChange={(e) => {
                                if (!e.target.checked)
                                    updateArgs((args) => ({
                                        ...args,
                                        subtitle: null,
                                        tran: null,
                                        tran_inmediate: false,
                                    }));
                                setConfig({
                                    ...config,
                                    subtitle: e.target.checked ? null : undefined,
                                    tran: null,
                                    tran_inmediate: false,
                                    only_subtitle: health.video !== null,
                                    allow_av1: config.allow_av1 || health.video !== null,
                                });
                            }}
                        />
                    </Box>
                </Tooltip>
                <Collapse
                    in={config.subtitle !== undefined}
                    timeout="auto"
                    unmountOnExit
                    sx={{ flexShrink: 0 }}
                >
                    <Box sx={{ display: "flex", flexDirection: "column", width: "100%" }}>
                        <SettingItemFrame
                            title="Original Language"
                            desc="Language of the original audio track."
                        >
                            <OrgLangSelector
                                clearOnly={subtitleLock !== null}
                                value={config.subtitle}
                                onChange={(value) => {
                                    updateArgs((args) =>
                                        args.subtitle === (config.subtitle ?? null)
                                            ? {
                                                  ...args,
                                                  subtitle: value,
                                                  tran: value ? args.tran : null,
                                                  tran_inmediate: value ? args.tran_inmediate : false,
                                              }
                                            : args,
                                    );
                                    setConfig({
                                        ...config,
                                        subtitle: value,
                                        tran: value ? config.tran : null,
                                        tran_inmediate: value ? config.tran_inmediate : false,
                                    });
                                }}
                            />
                        </SettingItemFrame>
                        <SettingItemFrame
                            title="Translate Subtitles"
                            desc="Translate the generated subtitles to another language."
                        >
                            <DestLangSelector
                                clearOnly={health.auto_translator !== null}
                                org={config.subtitle}
                                value={config.tran}
                                onChange={(value) => {
                                    updateArgs((args) =>
                                        args.tran === config.tran ? { ...args, tran: value } : args,
                                    );
                                    setConfig({ ...config, tran: value });
                                }}
                            />
                        </SettingItemFrame>
                        <SettingItemFrame
                            title="Generate Subtitles Only"
                            desc="Only generate subtitles without transcoding the video."
                        >
                            <Switch
                                checked={config.only_subtitle}
                                disabled={
                                    config.only_subtitle ? health.video !== null : subtitleLock !== null
                                }
                                onChange={(e) =>
                                    setConfig({
                                        ...config,
                                        only_subtitle: e.target.checked,
                                        allow_av1: config.allow_av1 || e.target.checked,
                                    })
                                }
                            />
                        </SettingItemFrame>
                        <SettingItemFrame
                            title="Prioritize translation"
                            desc="Move translation to the front of its queue once Whisper publishes the subtitles."
                        >
                            <Switch
                                checked={config.tran_inmediate}
                                disabled={subtitleLock !== null}
                                onChange={(e) => {
                                    const checked = e.target.checked;
                                    updateArgs((args) =>
                                        args.tran_inmediate === config.tran_inmediate
                                            ? { ...args, tran_inmediate: checked }
                                            : args,
                                    );
                                    setConfig({ ...config, tran_inmediate: checked });
                                }}
                            />
                        </SettingItemFrame>
                    </Box>
                </Collapse>
                <ButtonBase
                    onClick={() => setExtend(!extend)}
                    sx={{
                        display: config.only_subtitle ? "none" : "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        width: "100%",
                        mt: 1.5,
                        py: 1.5,
                    }}
                >
                    <Typography variant="h6" sx={{ fontWeight: "bold" }}>
                        Transcoder Settings
                    </Typography>
                    {extend ? <ExpandLessRoundedIcon /> : <ExpandMoreRoundedIcon />}
                </ButtonBase>
                <Collapse
                    in={extend && !config.only_subtitle}
                    timeout="auto"
                    unmountOnExit
                    sx={{ flexShrink: 0, width: "100%" }}
                >
                    <VideoSettings settings={settings} onChange={setSettings} editor />
                </Collapse>
            </NobarOverflow>
        </Box>
    );
}
