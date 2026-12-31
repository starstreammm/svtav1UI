import type { TaskInfo } from "./task";

interface TaskSummary {
    uid: number;
    group_uid: number;
    linked?: boolean;
    retry: number;
    display: { inputs: string[]; outputs: string[] };
    device: string | null;
    worker_name: string | null;
}

export type TaskGroup<T> = T & { related?: T[] };

export function stages<T>(task: TaskGroup<T>): T[] {
    return [task, ...(task.related ?? [])];
}

export function stageIds(task: TaskGroup<TaskSummary>) {
    const ids = new URLSearchParams();
    for (const stage of stages(task)) {
        if (!("pending" in stage && stage.pending)) ids.append("uid", String(stage.uid));
    }
    return ids;
}

export interface Execution extends TaskSummary {
    dispatch_eta: number | null;
}

interface WaitingBase extends TaskSummary {
    pending?: boolean;
    estimated_finish: string | null;
    planned_eta: number | null;
    eta: number | null;
    sort: number | null;
    error: string[];
}

export type ApiWaiting = WaitingBase & TaskInfo;
