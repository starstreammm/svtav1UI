import { ClearHistoryButton, useHistory, useDeleteHistory } from "~/hooks/history";
import { useFunctionHealth } from "~/hooks/health";
import { videoTaskLock } from "~/insert/video/function";
import { TaskList } from "~/components/task_list";
import FailedItem from "./item";

export default function Failed() {
    const health = useFunctionHealth();
    const { data: tasks, isError } = useHistory("failed");
    const remove = useDeleteHistory("failed");
    return (
        <TaskList
            title="Failed"
            tasks={tasks}
            error={isError}
            controls={!!tasks?.length && <ClearHistoryButton state="failed" />}
        >
            {(visible) =>
                visible.map((task) => (
                    <FailedItem
                        key={task.uid}
                        task={task}
                        lock={
                            task.type === "photo"
                                ? health.image
                                : task.type === "llm"
                                  ? health.translator
                                  : videoTaskLock(health, [task.args], !task.type.includes("video"))
                        }
                        onDelete={() => remove.mutate(task.uid)}
                    />
                ))
            }
        </TaskList>
    );
}
