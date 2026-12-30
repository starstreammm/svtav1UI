import { Box, Typography, Button, Switch, Collapse, Tooltip, ButtonBase } from "@mui/material";
import ExpandLessRoundedIcon from "@mui/icons-material/ExpandLessRounded";
import ExpandMoreRoundedIcon from "@mui/icons-material/ExpandMoreRounded";
import ReplayRoundedIcon from "@mui/icons-material/ReplayRounded";

import { useState, type SetStateAction, type Dispatch } from "react";

import type { TranscodeSettings } from "~/models/settings";
import type { VideoTranscodeArgs } from "~/models/task";
import type { VideoInsertConfig } from "../models";

import WorkerSelector from "~/components/worker_selector";
import { SettingItemFrame, SettingSwitch } from "~/components/settings/frame";
import { BitrateSetting, OutputPolicy, RetrySetting, VideoSettings } from "~/components/settings/transcode";
import { type LLMWorker, useFunctionHealth, useHealthQuery } from "~/hooks/health";
import { NobarOverflow } from "~/components/frame";
import { RotateSelector, LanguageSelector } from "~/components/select";
import { IslandHeader } from "../editor_layout";

export default function SettingsPanel({
    settings,
    setSettings,
    onReset,
    updateArgs,
    config,
    setConfig,
    llmWorker,
    hasSubtitles,
}: {
    llmWorker?: LLMWorker;
    hasSubtitles: boolean;
    settings: TranscodeSettings;
    setSettings: (settings: TranscodeSettings) => void;
    onReset: () => void;
    config: VideoInsertConfig;
    setConfig: Dispatch<SetStateAction<VideoInsertConfig>>;
    updateArgs: (update: (args: VideoTranscodeArgs) => VideoTranscodeArgs) => void;
}) {
    const [extend, setExtend] = useState(false);
    const health = useFunctionHealth();
    const { data } = useHealthQuery(false);
    const generating = config.subtitle !== undefined || hasSubtitles;
    const subtitleLock = health.whisper;

    return (
        <Box sx={{ display: "flex", flexDirection: "column", width: "100%", height: "100%", gap: 1 }}>
            <IslandHeader title="Settings" divider>
                <Button variant="outlined" onClick={onReset} startIcon={<ReplayRoundedIcon />}>
                    Reset
                </Button>
            </IslandHeader>
            <NobarOverflow>
                {!config.only_subtitle && (
                    <WorkerSelector
                        kind="video"
                        workers={data?.media_workers}
                        value={config.transcode_worker_id}
                        onChange={(id) => setConfig({ ...config, transcode_worker_id: id })}
                    />
                )}
                <SettingSwitch
                    title="Priority"
                    desc="Place the task at the front of the queue."
                    checked={config.priority}
                    onChange={(priority) => setConfig({ ...config, priority })}
                />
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
                            disabled={generating ? health.video !== null : subtitleLock !== null}
                            checked={generating}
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
                <Collapse in={generating} timeout="auto" unmountOnExit sx={{ flexShrink: 0 }}>
                    <Box sx={{ display: "flex", flexDirection: "column", width: "100%" }}>
                        <SettingItemFrame
                            title="Original Subtitles"
                            desc="Language of the original audio track."
                        >
                            <LanguageSelector
                                kind="source"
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
                        <WorkerSelector
                            kind="whisper"
                            workers={data?.media_workers}
                            value={config.whisper_worker_id}
                            onChange={(id) => setConfig({ ...config, whisper_worker_id: id })}
                        />
                        <SettingItemFrame
                            title="Translate Subtitles"
                            desc="Translate the generated subtitles to another language."
                        >
                            <LanguageSelector
                                kind="destination"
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
                        <WorkerSelector
                            kind="llm"
                            title="LLM worker"
                            workers={data?.llm_workers ?? []}
                            worker={llmWorker}
                            onChange={(id) => setConfig({ ...config, llm_worker_id: id })}
                        />
                        <SettingSwitch
                            title="Generate Subtitles Only"
                            desc="Only generate subtitles without transcoding the video."
                            checked={config.only_subtitle}
                            disabled={config.only_subtitle ? health.video !== null : subtitleLock !== null}
                            onChange={(checked) =>
                                setConfig({
                                    ...config,
                                    only_subtitle: checked,
                                    allow_av1: config.allow_av1 || checked,
                                })
                            }
                        />
                        <SettingSwitch
                            title="Prioritize translation"
                            desc="Move translation to the front of its queue once Whisper publishes the subtitles."
                            checked={config.tran_inmediate}
                            disabled={subtitleLock !== null}
                            onChange={(checked) => {
                                updateArgs((args) =>
                                    args.tran_inmediate === config.tran_inmediate
                                        ? { ...args, tran_inmediate: checked }
                                        : args,
                                );
                                setConfig({ ...config, tran_inmediate: checked });
                            }}
                        />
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
