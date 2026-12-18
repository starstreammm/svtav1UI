import { Typography } from "@mui/material";

import type { ImageTaskInfo, VideoTaskInfo } from "~/models/task";
import { ImageArgsComponent, ImageInfoComponent, VideoArgsComponent, VideoInfoComponent } from "~/components/task_info";
import { GridContainer, GridColumn } from "~/components/frame";




export function ImageWaitingDetails({ task, ...grid }: { task: ImageTaskInfo; extend?: boolean; colSpan?: number }) {
    return (
        <GridContainer {...grid}>
            <GridColumn title="Input Details" size={8}>
                {task.input.map((file, index) => (
                    <ImageInfoComponent
                        key={file.path}
                        image={file}
                        index={task.input.length > 1 ? index + 1 : undefined}
                    />
                ))}
            </GridColumn>
            <GridColumn title="Output Set" size={4}>
                <Typography>
                    <b>Output Path:</b>
                </Typography>
                <Typography sx={{
                    overflowWrap: "anywhere",
                    wordBreak: "break-all",
                    pl: 3,
                }}>
                    {task.output}
                </Typography>
                <ImageArgsComponent args={task.args} />
            </GridColumn>
        </GridContainer>
    );
}

export function VideoWaitingDetails({ task, ...grid }: { task: VideoTaskInfo; extend?: boolean; colSpan?: number }) {
    return (
        <GridContainer {...grid}>
            <GridColumn title="Input Details" size={4}>
                {task.input.map((video, index) => (
                    <VideoInfoComponent
                        key={index}
                        video={video}
                        index={task.input.length > 1 ? index + 1 : undefined}
                    />
                ))}
            </GridColumn>
            <GridColumn title="Output Set" size={4}>
                <Typography>
                    <b>Output Path:</b>
                </Typography>
                <Typography sx={{
                    overflowWrap: "anywhere",
                    wordBreak: "break-all",
                    pl: 3,
                }}>
                    {task.output}
                </Typography>
                <VideoArgsComponent task={task.args} />
            </GridColumn>
            <GridColumn title="FFmpeg Args" size={4}>
                {[
                    ["Preset", task.settings.preset],
                    ["Retry", task.settings.retry],
                    ["Overshoot Pct", task.settings.overshoot_pct],
                    ["Undershoot Pct", task.settings.undershoot_pct],
                    ["Min Section Pct", task.settings.minsection_pct],
                    ["Max Section Pct", task.settings.maxsection_pct],
                    ["Keyint", task.settings.keyint],
                    ["Lookahead", task.settings.lookahead],
                    ["SCD", task.settings.scd ? "Enabled" : "Disabled"],
                ].map(([key, value]) => (
                    <Typography key={key} sx={{
                        overflowWrap: "break-word",
                        wordBreak: "break-word",
                    }}>
                        <b>{key}:</b> {value}
                    </Typography>
                ))}
            </GridColumn>
        </GridContainer>
    );
}
