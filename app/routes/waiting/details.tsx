import { LLMCompletedDetails } from "~/routes/completed/details";
import { videoOutputs, type LLMTaskInfo, type ImageTaskInfo, type VideoTaskInfo } from "~/models/task";
import { Language } from "~/models/const";
import {
    ImageArgsComponent,
    MediaFiles,
    TaskFields,
    TaskPath,
    VideoArgsComponent,
} from "~/components/task_info";
import { GridContainer, GridColumn } from "~/components/frame";

export function WaitingDetails({
    task,
}: {
    task: ImageTaskInfo | VideoTaskInfo | (LLMTaskInfo & { type: "llm" });
}) {
    if (task.type === "llm") return <LLMCompletedDetails task={task} />;
    const { settings } = task;
    const encoding = task.type.includes("video");
    return (
        <GridContainer>
            <GridColumn title="Input">
                <MediaFiles files={task.input} />
            </GridColumn>
            <GridColumn title="Output">
                {task.type === "photo" ? (
                    <>
                        <TaskPath path={task.output} />
                        <ImageArgsComponent args={task.args} />
                    </>
                ) : (
                    <>
                        {videoOutputs(task).map((path) => (
                            <TaskPath key={path} path={path} />
                        ))}
                        {encoding ? (
                            <VideoArgsComponent task={task.args} />
                        ) : (
                            <TaskFields
                                items={[
                                    ["Language", task.args.subtitle ? Language[task.args.subtitle] : "—"],
                                    ["Translate to", task.args.tran ? Language[task.args.tran] : "None"],
                                    ["Trim start", `${task.args.trim_start}s`],
                                    ["Trim end", `${task.args.trim_end}s`],
                                ]}
                            />
                        )}
                    </>
                )}
                <TaskFields
                    items={[
                        ["Overwrite", settings.overwrite ? "On" : "Off"],
                        [
                            "Delete source",
                            (encoding || task.type === "photo") && settings.delete_source ? "On" : "Off",
                        ],
                        ["Retry limit", settings.retry],
                    ]}
                />
            </GridColumn>
            {encoding && (
                <GridColumn title="Encoding">
                    <TaskFields
                        items={[
                            ["Preset", settings.preset],
                            ["Bitrate limit", `${settings.max_bitrate_mb} Mbps`],
                            ["Keyframe interval", settings.keyint],
                            ["Lookahead", `${settings.lookahead} frames`],
                            ["Scene detection", settings.scd ? "On" : "Off"],
                            ["Overshoot", `${settings.overshoot_pct}%`],
                            ["Undershoot", `${settings.undershoot_pct}%`],
                            ["Min section", `${settings.minsection_pct}%`],
                            ["Max section", `${settings.maxsection_pct}%`],
                        ]}
                    />
                </GridColumn>
            )}
        </GridContainer>
    );
}
