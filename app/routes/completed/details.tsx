import type { ImageCompleted, VideoCompleted, ApiCompleted } from "~/models/completed";
import type { LLMTaskInfo } from "~/models/task";
import { Language } from "~/models/const";
import {
    ImageArgsComponent,
    MediaFiles,
    MediaInfo,
    TaskFields,
    TaskPath,
    VideoArgsComponent,
} from "~/components/task_info";
import { GridContainer, GridColumn } from "~/components/frame";

export function ImageCompletedDetails({ task }: { task: ImageCompleted }) {
    return (
        <GridContainer>
            <GridColumn title="Input">
                <MediaFiles files={task.input} />
            </GridColumn>
            <GridColumn title="Output">
                <MediaFiles files={task.output} originals={task.input} />
                <ImageArgsComponent args={task.args} />
            </GridColumn>
        </GridContainer>
    );
}

export function VideoCompletedDetails({ task }: { task: VideoCompleted }) {
    return (
        <GridContainer>
            <GridColumn title="Input">
                <MediaFiles files={task.input} />
            </GridColumn>
            <GridColumn title="Output">
                <MediaInfo file={task.output} />
                {Object.values(task.subtitles).map((path) => (
                    <TaskPath key={path} path={path} />
                ))}
            </GridColumn>
            <GridColumn title="Encoding">
                <VideoArgsComponent task={task.args} />
            </GridColumn>
        </GridContainer>
    );
}

export function LLMCompletedDetails({ task }: { task: LLMTaskInfo }) {
    return (
        <GridContainer>
            <GridColumn title="Input">
                <TaskPath path={task.input} />
                <TaskFields items={[["Source language", Language[task.args.original]]]} />
            </GridColumn>
            <GridColumn title="Output">
                <TaskPath path={task.output} />
                <TaskFields items={[["Target language", Language[task.args.destination]]]} />
            </GridColumn>
        </GridContainer>
    );
}

export function WhisperCompletedDetails({ task }: { task: Extract<ApiCompleted, { type: "whisper" }> }) {
    return (
        <GridContainer>
            <GridColumn title="Input">
                {task.input.map((path) => (
                    <TaskPath key={path} path={path} />
                ))}
            </GridColumn>
            <GridColumn title="Output">
                <TaskPath path={task.output} />
                <TaskFields items={[["Subtitle language", Language[task.args]]]} />
            </GridColumn>
        </GridContainer>
    );
}
