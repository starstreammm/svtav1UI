import { useState } from "react";
import type { ApiCompleted } from "~/models/completed";
import HistoryList from "~/components/history_list";
import { TaskDialog, TaskRow } from "~/components/task_list";
import TaskDetails from "~/components/task_details";

export default function Completed() {
    const [details, setDetails] = useState<ApiCompleted | null>(null);

    return (
        <>
            <HistoryList state="completed">
                {(task, onDelete) => (
                    <TaskRow key={task.uid} task={task} onOpen={() => setDetails(task)} onDelete={onDelete} />
                )}
            </HistoryList>
            {details && (
                <TaskDialog task={details} onClose={() => setDetails(null)}>
                    <TaskDetails task={details} />
                </TaskDialog>
            )}
        </>
    );
}
