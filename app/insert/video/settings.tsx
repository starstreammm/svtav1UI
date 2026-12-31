import { Collapse, IconButton, Paper, Stack, Switch, Tooltip } from "@mui/material";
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
import { islandGap } from "~/theme";
import { IslandHeader } from "../editor_layout";

export default function SettingsPanel({
    linked,
    settings,
    setSettings,
    onReset,
    updateArgs,
    config,
    setConfig,
    llmWorker,
    hasSubtitles,
}: {
    linked?: boolean;
    llmWorker?: LLMWorker;
    hasSubtitles: boolean;
    settings: TranscodeSettings;
    setSettings: (settings: TranscodeSettings) => void;
    onReset: (section: "settings" | "transcode") => Promise<boolean>;
    config: VideoInsertConfig;
    setConfig: Dispatch<SetStateAction<VideoInsertConfig>>;
    updateArgs: (update: (args: VideoTranscodeArgs) => VideoTranscodeArgs) => void;
}) {
    const [expanded, setExpanded] = useState(false);
    const health = useFunctionHealth();
    const { data } = useHealthQuery(false);
    const generating = config.subtitle !== undefined || hasSubtitles;
    const subtitleLock = health.whisper;

    const changeRotation = (rotate: number | null) => {
        updateArgs((args) => (args.rotate === config.rotate ? { ...args, rotate } : args));
        setConfig((current) => ({ ...current, rotate }));
    };

    return (
        <NobarOverflow>
            <Stack sx={{ flexShrink: 0, gap: islandGap, "& > .island": { p: { xs: 2, lg: 3 } } }}>
                <Paper className="island">
                    <IslandHeader title="Settings">
                        <Tooltip title="Reset settings">
                            <IconButton
                                aria-label="Reset settings"
                                onClick={async () => {
                                    if (await onReset("settings")) {
                                        if (!config.only_subtitle) changeRotation(null);
                                        setConfig((current) => ({ ...current, priority: false }));
                                    }
                                }}
                            >
                                <ReplayRoundedIcon />
                            </IconButton>
                        </Tooltip>
                    </IslandHeader>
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
                            <SettingItemFrame
                                title="Rotate"
                                desc="Rotate the video by the specified degrees."
                            >
                                <RotateSelector value={config.rotate} onChange={changeRotation} />
                            </SettingItemFrame>
                            <RetrySetting settings={settings} onChange={setSettings} editor="video" />
                        </>
                    )}
                </Paper>
                <Paper className="island">
                    <IslandHeader title="Subtitles">
                        <Tooltip title={(generating ? health.video : subtitleLock) ?? ""}>
                            <span>
                                <Switch
                                    slotProps={{ input: { "aria-label": "Generate Subtitles" } }}
                                    disabled={
                                        linked || (generating ? health.video !== null : subtitleLock !== null)
                                    }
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
                            </span>
                        </Tooltip>
                    </IslandHeader>
                    <Collapse in={generating} timeout="auto" unmountOnExit>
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
                        {config.subtitle && (
                            <>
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
                                {config.tran && (
                                    <WorkerSelector
                                        kind="llm"
                                        inline
                                        title="LLM worker"
                                        workers={data?.llm_workers ?? []}
                                        worker={llmWorker}
                                        onChange={(id) => setConfig({ ...config, llm_worker_id: id })}
                                    />
                                )}
                            </>
                        )}
                        <SettingSwitch
                            title="Generate Subtitles Only"
                            desc="Only generate subtitles without transcoding the video."
                            checked={config.only_subtitle}
                            disabled={
                                linked ||
                                (config.only_subtitle ? health.video !== null : subtitleLock !== null)
                            }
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
                    </Collapse>
                </Paper>
                {!config.only_subtitle && (
                    <Paper className="island">
                        <IslandHeader title="Transcode">
                            <Tooltip title="Reset transcode settings">
                                <IconButton
                                    aria-label="Reset transcode settings"
                                    onClick={async () => {
                                        if (await onReset("transcode")) {
                                            setConfig((current) => ({
                                                ...current,
                                                transcode_worker_id: null,
                                            }));
                                        }
                                    }}
                                >
                                    <ReplayRoundedIcon />
                                </IconButton>
                            </Tooltip>
                            <IconButton
                                aria-label={
                                    expanded ? "Collapse transcode settings" : "Expand transcode settings"
                                }
                                aria-expanded={expanded}
                                onClick={() => setExpanded((open) => !open)}
                            >
                                {expanded ? <ExpandLessRoundedIcon /> : <ExpandMoreRoundedIcon />}
                            </IconButton>
                        </IslandHeader>
                        <Collapse in={expanded} timeout="auto" unmountOnExit>
                            <WorkerSelector
                                kind="video"
                                workers={data?.media_workers}
                                value={config.transcode_worker_id}
                                onChange={(id) => setConfig({ ...config, transcode_worker_id: id })}
                            />
                            <BitrateSetting settings={settings} onChange={setSettings} stacked />
                            <VideoSettings settings={settings} onChange={setSettings} editor />
                        </Collapse>
                    </Paper>
                )}
            </Stack>
        </NobarOverflow>
    );
}
