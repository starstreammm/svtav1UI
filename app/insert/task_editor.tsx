import type { ApiFailed } from "~/models/failed";
import type { ApiWaiting } from "~/models/waiting";
import ImageInsert from "./image";
import LLMInsert from "./llm";
import VideoInsert from "./video";

function editorProps<T extends ApiWaiting | ApiFailed>(task: T) {
    return "kind" in task ? { retry_task: task } : { edit_task: task };
}

export default function TaskEditor({
    task,
    ...events
}: {
    task: ApiWaiting | ApiFailed;
    onClose: () => void;
    onCancel: () => void;
}) {
    if (task.type === "photo") return <ImageInsert {...editorProps(task)} {...events} />;
    if (task.type === "llm") return <LLMInsert {...editorProps(task)} {...events} />;
    return <VideoInsert {...editorProps(task)} {...events} />;
}
