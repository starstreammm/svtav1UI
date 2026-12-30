import { Box, Typography, type TypographyVariant } from "@mui/material";

import ExpandMore from "@mui/icons-material/ExpandMoreRounded";
import type { VideoInfo, VideoTranscodeArgs, ImageInfo, ImageTranscodeArgs } from "~/models/task";
import { Language, Rotate } from "~/models/const";


export function PhotoSummary({ folder, count }: { folder: string; count: number }) {
    return (
        <Box
            component="span"
            sx={{
                display: "flex",
                alignItems: "baseline",
                flexWrap: "wrap",
                columnGap: 0.75,
                maxWidth: "100%",
            }}
        >
            <Box
                component="strong"
                title={folder}
                sx={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
            >
                {folder}
            </Box>
            <Typography component="span" variant="caption" color="text.secondary" noWrap>
                + {count} {count === 1 ? "image" : "images"}
            </Typography>
        </Box>
    );
}


export function formatBytes(bytes: number): string {
    if (bytes === 0) return "0 B";

    const k = 1024;
    const sizes = ["B", "KB", "MB", "GB", "TB"];

    const i = Math.floor(Math.log(bytes) / Math.log(k));

    return `${parseFloat((bytes / k ** i).toFixed(2))} ${sizes[i]}`;
}


export function TaskInfoItemBase({
    content,
    size = "body2",
}: {
    content: TaskField[];
    size?: TypographyVariant;
}) {
    return (
        <>
            {content.map(([key, value]) => (
                <Typography
                    key={key}
                    variant={size}
                    sx={{
                        overflowWrap: "anywhere",
                        wordBreak: "break-all",
                        textIndent: "3em hanging",
                    }}
                >
                    <Box component="b" sx={{ color: "secondary.dark" }}>
                        {key}:
                    </Box>{" "}
                    {value}
                </Typography>
            ))}
        </>
    );
}

export type TaskField = [label: string, value: string | number, width?: "full"];

export function TaskFields({ items }: { items: TaskField[] }) {
    return (
        <dl className="task-fields">
            {items.map(([label, value, width]) => (
                <div key={label} className={width}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                </div>
            ))}
        </dl>
    );
}

export function TaskPath({ path }: { path: string }) {
    const split = path.lastIndexOf("/") + 1;
    return (
        <span className="task-file-path" dir="auto">
            <span>{path.slice(0, split)}</span>
            <strong>{path.slice(split)}</strong>
        </span>
    );
}

export function MediaFiles({
    files,
    originals,
}: {
    files: (ImageInfo | VideoInfo)[];
    originals?: ImageInfo[];
}) {
    return files.map((file, index) => (
        <MediaInfo
            key={file.path}
            file={file}
            index={files.length > 1 ? index + 1 : undefined}
            originalSize={originals?.[index].size}
        />
    ));
}

export function MediaInfo({
    file,
    index,
    originalSize,
    editor = false,
}: {
    file: VideoInfo | ImageInfo;
    index?: number;
    originalSize?: number;
    editor?: boolean;
}) {
    const fields: TaskField[] = [
        ["Size", formatBytes(file.size)],
        ["Resolution", `${file.width} × ${file.height}`],
    ];
    if ("codec" in file) {
        fields.push(
            ["Codec", file.codec],
            ["Duration", `${Math.floor(file.duration / 60)}m ${Math.floor(file.duration % 60)}s`],
            ["Frame rate", `${file.frame_rate} fps`],
            ["Video bitrate", `${(file.bit_rate / 1e6).toFixed(2)} Mbps`],
            ["Audio bitrate", `${(file.audio_bit_rate / 1000).toFixed(2)} kbps`],
        );
    } else if (originalSize !== undefined) {
        fields.push([
            "Size reduction",
            originalSize ? `${((1 - file.size / originalSize) * 100).toFixed(2)}%` : "—",
        ]);
    }
    fields.push(
        ["Pixel format", file.pix_fmt],
        ["SAR", file.sar],
        ["Color space", file.color_space],
        ["Transfer", file.color_transfer],
        ["Primaries", file.color_primaries],
    );
    if ("output_name" in file && originalSize === undefined) {
        fields.push(
            ["Output name", file.output_name],
            ["Output format", file.output_pix_fmt],
            ["Rotation", file.rotate === null ? "None" : Rotate[file.rotate]],
            ["SAR fix", file.sar_fix || "None", "full"],
            ["Zscale", file.zscale, "full"],
        );
    }
    if (editor) {
        return (
            <TaskInfoItemBase
                size="body1"
                content={[
                    ["Name", file.path.slice(file.path.lastIndexOf("/") + 1)],
                    ["Path", file.path],
                    ...fields,
                ]}
            />
        );
    }
    if (index === undefined) {
        return (
            <>
                <TaskPath path={file.path} />
                <TaskFields items={fields} />
            </>
        );
    }
    return (
        <details className="task-file" open={index === 1}>
            <summary>
                <span className="task-file-number">{index}</span>
                <TaskPath path={file.path} />
                <ExpandMore fontSize="small" />
            </summary>
            <TaskFields items={fields} />
        </details>
    );
}

export function VideoArgsComponent({ task }: { task: VideoTranscodeArgs }) {
    return (
        <TaskFields
            items={[
                ["Video bitrate", `${(task.video_br / 1e6).toFixed(2)} Mbps`],
                ["Audio bitrate", `${(task.audio_br / 1000).toFixed(2)} kbps`],
                ["Pixel format", task.pix_fmt],
                ["Rotation", task.rotate === null ? "None" : Rotate[task.rotate]],
                ["Trim start", `${task.trim_start}s`],
                ["Trim end", `${task.trim_end}s`],
                ["Subtitles", task.subtitle ? Language[task.subtitle] : "None"],
                ["Translate to", task.tran ? Language[task.tran] : "None"],
                ["Prioritize translation", task.tran_inmediate ? "On" : "Off"],
                ["SAR fix", task.sar_fix || "None"],
                ["Zscale", task.zscale, "full"],
            ]}
        />
    );
}

export function ImageArgsComponent({ args }: { args: ImageTranscodeArgs }) {
    return (
        <TaskFields
            items={[
                ["CRF", args.crf],
                ["Photo preset", args.cpu_used],
            ]}
        />
    );
}
