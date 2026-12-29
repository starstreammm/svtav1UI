import { Switch } from "@mui/material";
import type { TranscodeSettings } from "~/models/settings";
import type { ImageTranscodeArgs } from "~/models/task";
import { SettingItemFrame } from "./frame";
import { SettingSlider } from "./slider";

interface SettingsProps {
    settings: TranscodeSettings;
    onChange: (settings: TranscodeSettings) => void;
}

export function OutputPolicy({
    settings,
    onChange,
    subtitleOnly = false,
}: SettingsProps & { subtitleOnly?: boolean }) {
    return (
        <>
            <SettingItemFrame title="Overwrite" desc="Overwrite the output file if it already exists.">
                <Switch
                    checked={settings.overwrite}
                    onChange={(_, overwrite) => onChange({ ...settings, overwrite })}
                />
            </SettingItemFrame>
            {!subtitleOnly && (
                <SettingItemFrame
                    title="Delete Source File"
                    desc="Delete the source file after successful processing."
                >
                    <Switch
                        checked={settings.delete_source}
                        onChange={(_, delete_source) => onChange({ ...settings, delete_source })}
                    />
                </SettingItemFrame>
            )}
        </>
    );
}

export function RetrySetting({ settings, onChange, editor }: SettingsProps & { editor?: "photo" | "video" }) {
    return (
        <SettingItemFrame title="Retry" desc="Number of times to retry a failed task.">
            <SettingSlider
                value={settings.retry}
                onChange={(retry) => onChange({ ...settings, retry })}
                min={0}
                max={8}
                step={1}
                field={false}
                maxWidth={editor === "video" ? 188 : undefined}
                field_width={!editor}
            />
        </SettingItemFrame>
    );
}

export function BitrateSetting({ settings, onChange, stacked }: SettingsProps & { stacked?: boolean }) {
    return (
        <SettingItemFrame stacked={stacked} title="Max Bitrate Per Second (Mbps)">
            <SettingSlider
                value={settings.max_bitrate_mb}
                onChange={(max_bitrate_mb) => onChange({ ...settings, max_bitrate_mb })}
                min={0.1}
                max={338}
                step={0.1}
                field
                maxWidth={stacked ? "calc(100% - 91px)" : undefined}
            />
        </SettingItemFrame>
    );
}

const videoSliders = [
    ["lookahead", 120, "Lookahead", "Number of frames to look ahead for better encoding decisions."],
    ["overshoot_pct", 100],
    ["undershoot_pct", 100],
    ["minsection_pct", 100],
    ["maxsection_pct", 10000],
] as const;

export function VideoSettings({ settings, onChange, editor = false }: SettingsProps & { editor?: boolean }) {
    const width = editor ? "calc(100% - 91px)" : undefined;
    return (
        <>
            <SettingItemFrame stacked={editor} title="Preset">
                <SettingSlider
                    value={settings.preset}
                    onChange={(preset) => onChange({ ...settings, preset })}
                    min={0}
                    max={12}
                    step={1}
                    field={false}
                    field_width={!editor}
                    maxWidth={width}
                />
            </SettingItemFrame>
            {!editor && <BitrateSetting settings={settings} onChange={onChange} />}
            <SettingItemFrame
                stacked={editor}
                title="Keyint (seconds)"
                desc="Maximum interval between keyframes in seconds."
            >
                <SettingSlider
                    value={Number(settings.keyint.replace("s", ""))}
                    onChange={(value) => onChange({ ...settings, keyint: `${value}s` })}
                    min={1}
                    max={60}
                    step={1}
                    field
                    maxWidth={width}
                />
            </SettingItemFrame>
            {videoSliders.map(
                ([key, max, title, desc]) =>
                    (editor || key !== "minsection_pct") && (
                        <SettingItemFrame key={key} stacked={editor} title={title ?? key} desc={desc}>
                            <SettingSlider
                                value={settings[key]}
                                onChange={(value) => onChange({ ...settings, [key]: value })}
                                min={0}
                                max={max}
                                step={1}
                                field
                                maxWidth={width}
                            />
                        </SettingItemFrame>
                    ),
            )}
            <SettingItemFrame title="scd">
                <Switch checked={settings.scd} onChange={(_, scd) => onChange({ ...settings, scd })} />
            </SettingItemFrame>
        </>
    );
}

export function PhotoSettings({
    args,
    onChange,
}: {
    args: ImageTranscodeArgs;
    onChange: (args: ImageTranscodeArgs) => void;
}) {
    return (
        <>
            <SettingItemFrame title="CRF" desc="Constant Rate Factor, lower is better quality.">
                <SettingSlider
                    value={args.crf}
                    onChange={(crf) => onChange({ crf, cpu_used: args.cpu_used })}
                    min={0}
                    max={63}
                    step={1}
                    field
                />
            </SettingItemFrame>
            <SettingItemFrame
                title="Photo preset"
                desc="Encoding quality, lower is slower but better quality."
            >
                <SettingSlider
                    value={args.cpu_used}
                    onChange={(cpu_used) => onChange({ crf: args.crf, cpu_used })}
                    min={0}
                    max={12}
                    step={1}
                    field
                />
            </SettingItemFrame>
        </>
    );
}
