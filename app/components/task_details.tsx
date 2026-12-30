import type { ApiCompleted } from "~/models/completed";
import { videoOutputs, type TaskInfo } from "~/models/task";
import { Language, type LanguageKey } from "~/models/const";
import { TaskGrid } from "./frame";
import {
    ImageArgsComponent,
    MediaFiles,
    MediaInfo,
    TaskFields,
    TaskPath,
    VideoArgsComponent,
} from "./task_info";

function SubtitleFile({ path, label, language }: { path: string; label: string; language: LanguageKey }) {
    return (
        <>
            <TaskPath path={path} />
            <TaskFields items={[[label, Language[language]]]} />
        </>
    );
}

export default function TaskDetails({ task }: { task: TaskInfo | ApiCompleted }) {
    if (task.type === "llm") {
        return (
            <TaskGrid
                input={
                    <SubtitleFile path={task.input} label="Source language" language={task.args.original} />
                }
                output={
                    <SubtitleFile
                        path={task.output}
                        label="Target language"
                        language={task.args.destination}
                    />
                }
            />
        );
    }
    if ("finished_time" in task) {
        if (task.type === "whisper") {
            return (
                <TaskGrid
                    input={task.input.map((path) => (
                        <TaskPath key={path} path={path} />
                    ))}
                    output={
                        <SubtitleFile path={task.output} label="Subtitle language" language={task.args} />
                    }
                />
            );
        }
        return (
            <TaskGrid
                input={<MediaFiles files={task.input} />}
                output={
                    task.type === "photo" ? (
                        <>
                            <MediaFiles files={task.output} originals={task.input} />
                            <ImageArgsComponent args={task.args} />
                        </>
                    ) : (
                        <>
                            <MediaInfo file={task.output} />
                            {Object.values(task.subtitles).map((path) => (
                                <TaskPath key={path} path={path} />
                            ))}
                        </>
                    )
                }
                encoding={task.type === "video" && <VideoArgsComponent task={task.args} />}
            />
        );
    }

    const { settings } = task;
    const encoding = task.type.includes("video");
    return (
        <TaskGrid
            input={<MediaFiles files={task.input} />}
            output={
                <>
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
                </>
            }
            encoding={
                encoding && (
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
                )
            }
        />
    );
}
