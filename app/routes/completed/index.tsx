import HistoryList from "~/components/history_list";
import { TaskRow } from "~/components/task_list";

export default function Completed() {
    return (
        <HistoryList state="completed">
            {(task, onDelete) => <TaskRow key={task.group_uid} task={task} onDelete={onDelete} />}
        </HistoryList>
    );
}
