import { stageIds, type ApiWaiting, type TaskGroup } from "~/models/waiting";
import { api } from "~/hooks/api";
import { pushError } from "~/components/error_popout";

interface ApiSort {
    uid: number;
    grouped: boolean;
    last?: number;
    next?: number;
}

export async function fetchWaitingList(path: "task/waiting" | "task/waiting/llm") {
    try {
        return await api
            .get(path, { searchParams: path === "task/waiting" ? { grouped: true } : undefined })
            .json<TaskGroup<ApiWaiting>[]>();
    } catch (error) {
        pushError(error, path === "task/waiting" ? "Fetch waiting tasks" : "Fetch LLM waiting tasks");
        throw error;
    }
}

export async function resortWaitingItem(sort: ApiSort) {
    try {
        await api.post("task/waiting/sort", { json: sort });
    } catch (error) {
        pushError(error, "Resort waiting tasks");
        throw error;
    }
}

export async function deleteWaitingItem(task: TaskGroup<ApiWaiting>) {
    try {
        await api.post("task/waiting/delete", { searchParams: stageIds(task) });
    } catch (error) {
        pushError(error, `Delete task ${task.group_uid}`);
        throw error;
    }
}
