import { TaskFields, type TaskField } from "~/components/task_info";
import { Language, Rotate } from "~/models/const";
import type { ImageInfo, VideoInfo, VideoTranscodeArgs } from "~/models/task";
import { dynamicRange, formatTimestamp, outputColor, videoRates } from "./media";

export type FileDetailsProps =
    | { type: "image"; info: ImageInfo }
    | {
          type: "video";
          info: VideoInfo;
          args: VideoTranscodeArgs | null;
          onlySubtitle: boolean;
          mergedDuration?: number;
          maxBitrate: number;
      };

export default function FileDetails(props: FileDetailsProps) {
    const file = props.info;
    const folder = file.path.slice(0, file.path.lastIndexOf("/") + 1);
    const fields: TaskField[] = [];
    const encoding = props.type === "image" ? props.info : props.onlySubtitle ? null : props.args;

    function compare(label: string, source: string, target?: string | null) {
        const value = source || "N/A";
        fields.push([label, target && target !== value ? `${value} → ${target}` : value]);
    }

    // The worker pads to even dimensions before applying rotation. A custom scale
    // expression cannot be resolved from probe metadata alone.
    if (encoding && !encoding.sar_fix) {
        const width = file.width + (file.width % 2);
        const height = file.height + (file.height % 2);
        const resolution =
            encoding.rotate !== null && encoding.rotate < 4 ? `${height} × ${width}` : `${width} × ${height}`;
        if (resolution !== `${file.width} × ${file.height}`) fields.push(["Output resolution", resolution]);
    }
    if (props.type === "video") {
        const { info: file, args, mergedDuration, onlySubtitle, maxBitrate } = props;
        const merged = mergedDuration !== undefined ? args : null;
        const rates = merged && !onlySubtitle ? videoRates(merged, maxBitrate) : null;
        if (args) {
            const duration = (mergedDuration ?? file.duration) - args.trim_start - args.trim_end;
            if (duration !== file.duration) fields.push(["Output duration", formatTimestamp(duration)]);
        }
        compare("Video bitrate", `${(file.bit_rate / 1e6).toFixed(2)} Mbps`, rates?.video);
        compare("Audio bitrate", `${(file.audio_bit_rate / 1000).toFixed(2)} kbps`, rates?.audio);
        // Merged clips have no inline output summary of their own.
        if (merged) {
            fields.push(
                onlySubtitle
                    ? ["Format", "SRT"]
                    : ["Rotation", merged.rotate === null ? "None" : Rotate[merged.rotate]],
                ["Trim start", `${merged.trim_start}s`],
                ["Trim end", `${merged.trim_end}s`],
                ["Subtitles", merged.subtitle ? Language[merged.subtitle] : "None"],
            );
            if (merged.tran) fields.push(["Translate to", Language[merged.tran]]);
        }
        if (args?.tran) {
            fields.push(["Prioritize translation", args.tran_inmediate ? "On" : "Off"]);
        }
        compare("Pixel format", file.pix_fmt, onlySubtitle ? undefined : args?.pix_fmt);
    } else if (props.info.pix_fmt !== props.info.output_pix_fmt) {
        fields.push(["Input pixel format", props.info.pix_fmt]);
    }
    compare("SAR", file.sar, encoding ? "1:1" : undefined);

    const color = encoding && outputColor(encoding.zscale);
    compare("Color space", file.color_space, color?.matrix);
    compare("Transfer", file.color_transfer, color?.transfer);
    compare("Primaries", file.color_primaries, color?.primaries);
    if (props.type === "video" && color?.transfer) {
        const range = dynamicRange(color.transfer);
        if (range !== dynamicRange(file.color_transfer)) fields.push(["Output dynamic range", range]);
    }

    return (
        <div className="file-details">
            {folder && (
                <span className="task-file-path" dir="auto">
                    {folder}
                </span>
            )}
            <TaskFields items={fields} />
            {encoding && (
                <details>
                    <summary>Filters</summary>
                    <TaskFields
                        items={[
                            ["SAR fix", encoding.sar_fix || "None", "full"],
                            ["Zscale", encoding.zscale, "full"],
                        ]}
                    />
                </details>
            )}
        </div>
    );
}
