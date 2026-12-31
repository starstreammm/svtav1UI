import type { ReactNode } from "react";
import { type History, useHistory } from "~/hooks/history";
import type { TaskGroup } from "~/models/waiting";
import { ConfirmButton } from "./action_dialog";
import { TaskList } from "./task_list";

export default function HistoryList<K extends keyof History>({
    state,
    children,
}: {
    state: K;
    children: (task: TaskGroup<History[K]>, onDelete: () => void, refresh: () => void) => ReactNode;
}) {
    const { tasks, isError, remove, clear, refresh } = useHistory(state);
    return (
        <TaskList<History[K]>
            title={state === "completed" ? "Completed" : "Failed"}
            tasks={tasks}
            error={isError}
            controls={
                !!tasks?.length && (
                    <ConfirmButton
                        variant="contained"
                        disabled={clear.isPending}
                        question={`Clear all ${state} tasks from history? Files will not be deleted.`}
                        onConfirm={() => clear.mutate()}
                    >
                        Clear List
                    </ConfirmButton>
                )
            }
        >
            {(visible) => visible.map((task) => children(task, () => remove.mutate(task), refresh))}
        </TaskList>
    );
}
