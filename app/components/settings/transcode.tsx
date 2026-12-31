import type { TranscodeSettings } from "~/models/settings";
import type { ImageTranscodeArgs } from "~/models/task";
import { SettingSwitch } from "./frame";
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
            <SettingSwitch
                title="Overwrite"
                desc="Overwrite the output file if it already exists."
                checked={settings.overwrite}
                onChange={(overwrite) => onChange({ ...settings, overwrite })}
            />
            {!subtitleOnly && (
                <SettingSwitch
                    title="Delete Source File"
                    desc="After successful processing, delete the source file and its immediate folder if empty."
                    checked={settings.delete_source}
                    onChange={(delete_source) => onChange({ ...settings, delete_source })}
                />
            )}
        </>
    );
}

export function RetrySetting({ settings, onChange, editor }: SettingsProps & { editor?: "photo" | "video" }) {
    return (
        <SettingSlider
            title="Retry"
            desc={
                editor
                    ? "Number of times to retry a failed task."
                    : "Retries per failed media task or missing translation line. Lines still missing are omitted."
            }
            value={settings.retry}
            onChange={(retry) => onChange({ ...settings, retry })}
            min={0}
            max={8}
            field={false}
            maxWidth={editor === "video" ? 188 : undefined}
            reserveSpace={!editor}
        />
    );
}

export function BitrateSetting({ settings, onChange, stacked }: SettingsProps & { stacked?: boolean }) {
    return (
        <SettingSlider
            stacked={stacked}
            title="Max Bitrate Per Second (Mbps)"
            value={settings.max_bitrate_mb}
            onChange={(max_bitrate_mb) => onChange({ ...settings, max_bitrate_mb })}
            min={0.1}
            max={338}
            step={0.1}
            maxWidth={stacked ? "calc(100% - 91px)" : undefined}
        />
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
            <SettingSlider
                stacked={editor}
                title="Preset"
                value={settings.preset}
                onChange={(preset) => onChange({ ...settings, preset })}
                min={0}
                max={12}
                field={false}
                reserveSpace={!editor}
                maxWidth={width}
            />
            {!editor && <BitrateSetting settings={settings} onChange={onChange} />}
            <SettingSlider
                stacked={editor}
                title="Keyint (seconds)"
                desc="Maximum interval between keyframes in seconds."
                value={Number(settings.keyint.replace("s", ""))}
                onChange={(value) => onChange({ ...settings, keyint: `${value}s` })}
                min={1}
                max={60}
                maxWidth={width}
            />
            {videoSliders.map(
                ([key, max, title, desc]) =>
                    (editor || key !== "minsection_pct") && (
                        <SettingSlider
                            key={key}
                            stacked={editor}
                            title={title ?? key}
                            desc={desc}
                            value={settings[key]}
                            onChange={(value) => onChange({ ...settings, [key]: value })}
                            min={0}
                            max={max}
                            maxWidth={width}
                        />
                    ),
            )}
            <SettingSwitch
                title="scd"
                checked={settings.scd}
                onChange={(scd) => onChange({ ...settings, scd })}
            />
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
            <SettingSlider
                title="CRF"
                desc="Constant Rate Factor, lower is better quality."
                value={args.crf}
                onChange={(crf) => onChange({ crf, cpu_used: args.cpu_used })}
                min={0}
                max={63}
            />
            <SettingSlider
                title="Photo preset"
                desc="Encoding quality, lower is slower but better quality."
                value={args.cpu_used}
                onChange={(cpu_used) => onChange({ crf: args.crf, cpu_used })}
                min={0}
                max={12}
            />
        </>
    );
}
