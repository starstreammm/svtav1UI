import type { ApiWaiting, LLMWaiting } from "~/models/waiting";
import { api } from "~/hooks/api";
import { pushError } from "~/components/error_popout";

interface ApiSort {
    uid: number;
    last?: number;
    next?: number;
}

export async function fetchWaitingList(path: "task/waiting" | "task/waiting/llm") {
    try {
        return await api.get(path).json<(ApiWaiting | LLMWaiting)[]>();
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

export async function deleteWaitingItem(uid: number) {
    try {
        await api.post("task/waiting/delete", { searchParams: { uid } });
    } catch (error) {
        pushError(error, `Delete task ${uid}`);
        throw error;
    }
}
