import { useState } from "react";
import type { ApiCompleted } from "~/models/completed";
import { ClearHistoryButton, useHistory, useDeleteHistory } from "~/hooks/history";
import { TaskDialog, TaskList, TaskRow } from "~/components/task_list";
import {
    ImageCompletedDetails,
    VideoCompletedDetails,
    LLMCompletedDetails,
    WhisperCompletedDetails,
} from "./details";

export default function Completed() {
    const { data: tasks, isError } = useHistory("completed");
    const remove = useDeleteHistory("completed");
    const [details, setDetails] = useState<ApiCompleted | null>(null);

    return (
        <>
            <TaskList
                title="Completed"
                tasks={tasks}
                error={isError}
                controls={!!tasks?.length && <ClearHistoryButton state="completed" />}
            >
                {(visible) =>
                    visible.map((task) => (
                        <TaskRow
                            key={task.uid}
                            task={task}
                            onOpen={() => setDetails(task)}
                            onDelete={() => remove.mutate(task.uid)}
                        />
                    ))
                }
            </TaskList>
            {details && (
                <TaskDialog task={details} onClose={() => setDetails(null)}>
                    {details.type === "photo" && <ImageCompletedDetails task={details} />}
                    {details.type === "video" && <VideoCompletedDetails task={details} />}
                    {details.type === "llm" && <LLMCompletedDetails task={details} />}
                    {details.type === "whisper" && <WhisperCompletedDetails task={details} />}
                </TaskDialog>
            )}
        </>
    );
}
