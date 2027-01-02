import { useEffect, useState } from "react";
import { stageIds, stages, type ApiWaiting, type TaskGroup } from "~/models/waiting";
import { api, apiEvents } from "~/hooks/api";
import { pushError } from "~/components/error_popout";

interface ApiSort {
    uid: number;
    grouped: boolean;
    last?: number;
    next?: number;
}

export type LiveWaiting = ApiWaiting & { receivedAt: number };
export type WaitingGroup = TaskGroup<LiveWaiting>;
type Forecast = Pick<
    ApiWaiting,
    "device" | "worker_name" | "planned_eta" | "estimated_finish" | "earliest_finish"
>;

interface WaitingDelta {
    reset: boolean;
    remove: number[];
    upsert: [number, TaskGroup<ApiWaiting>][];
    forecasts: Record<number, (Forecast | null)[]>;
}

function applyDelta(previous: WaitingGroup[], delta: WaitingDelta, receivedAt: number) {
    const replaced = new Set(delta.remove);
    for (const [, task] of delta.upsert) replaced.add(task.group_uid);
    const rows: WaitingGroup[] = [];
    const prior = new Map<number, WaitingGroup>();

    function update(task: TaskGroup<ApiWaiting>, old?: WaitingGroup): WaitingGroup {
        const forecasts = delta.forecasts[task.group_uid];
        // A rename or reorder can change a row without changing its finish forecast.
        const before = old && stages<LiveWaiting>(old);
        const unchanged =
            before &&
            before.length === forecasts.length &&
            stages<ApiWaiting>(task).every(
                (part, i) =>
                    part.uid === before[i].uid &&
                    part.eta === before[i].eta &&
                    (forecasts[i]?.estimated_finish ?? null) === before[i].estimated_finish &&
                    forecasts[i]?.earliest_finish === before[i].earliest_finish,
            );
        const anchor = unchanged ? before[0].receivedAt : receivedAt;
        function stage(part: ApiWaiting, index: number): LiveWaiting {
            const forecast = forecasts[index];
            return {
                ...part,
                device: forecast?.device ?? null,
                worker_name: forecast?.worker_name ?? null,
                planned_eta: forecast?.planned_eta ?? null,
                estimated_finish: forecast?.estimated_finish ?? null,
                earliest_finish: forecast?.earliest_finish,
                receivedAt: anchor,
            };
        }
        return { ...stage(task, 0), related: task.related?.map((part, i) => stage(part, i + 1)) };
    }

    if (!delta.reset) {
        for (const task of previous) {
            if (replaced.has(task.group_uid)) prior.set(task.group_uid, task);
            else rows.push(delta.forecasts[task.group_uid] ? update(task, task) : task);
        }
    }
    for (const [index, task] of delta.upsert) rows.splice(index, 0, update(task, prior.get(task.group_uid)));
    return rows;
}

export function useWaitingList(translations: boolean) {
    const [data, setData] = useState<WaitingGroup[]>();
    const [isError, setError] = useState(false);
    useEffect(() => {
        let stream: EventSource;
        let retry: number | undefined;
        function connect() {
            stream = apiEvents(`task/waiting/stream?llm=${translations}`);
            stream.onmessage = (event) => {
                const receivedAt = Date.now();
                const delta: WaitingDelta = JSON.parse(event.data);
                setData((previous) => applyDelta(previous ?? [], delta, receivedAt));
                setError(false);
            };
            stream.onerror = () => {
                setError(true);
                // EventSource retries interrupted streams itself, but not HTTP failures.
                if (stream.readyState === EventSource.CLOSED) retry = window.setTimeout(connect, 3000);
            };
        }
        connect();
        return () => {
            window.clearTimeout(retry);
            stream.close();
        };
    }, [translations]);
    return { data, isError };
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
