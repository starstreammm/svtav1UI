import HistoryList from "~/components/history_list";
import { useFunctionHealth } from "~/hooks/health";
import { videoTaskLock } from "~/insert/video/function";
import type { ApiFailed } from "~/models/failed";
import FailedItem from "./item";

export default function Failed() {
    const health = useFunctionHealth();
    const lock = (part: ApiFailed) =>
        part.type === "photo"
            ? health.image
            : part.type === "llm"
              ? health.translator
              : videoTaskLock(health, [part.args], !part.type.includes("video"));
    return (
        <HistoryList state="failed">
            {(task, onDelete, refresh) => (
                <FailedItem
                    key={task.group_uid}
                    task={task}
                    lock={lock}
                    onDelete={onDelete}
                    refresh={refresh}
                />
            )}
        </HistoryList>
    );
}
