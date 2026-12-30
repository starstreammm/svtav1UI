import HistoryList from "~/components/history_list";
import { useFunctionHealth } from "~/hooks/health";
import { videoTaskLock } from "~/insert/video/function";
import FailedItem from "./item";

export default function Failed() {
    const health = useFunctionHealth();
    return (
        <HistoryList state="failed">
            {(task, onDelete) => (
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
                    onDelete={onDelete}
                />
            )}
        </HistoryList>
    );
}
