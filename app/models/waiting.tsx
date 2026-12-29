import type { ImageTaskInfo, VideoTaskInfo, LLMTaskInfo } from "./task";

interface TaskSummary {
    uid: number;
    retry: number;
    display: { inputs: string[]; outputs: string[] };
    device: string | null;
    worker_name: string | null;
}

export interface Execution extends TaskSummary {
    dispatch_eta: number | null;
}

interface WaitingBase extends TaskSummary {
    estimated_finish: string | null;
    planned_eta: number | null;
    eta: number;
    sort: number;
    error: string[];
}

export interface ImageWaiting extends WaitingBase, ImageTaskInfo {}

export interface VideoWaiting extends WaitingBase, VideoTaskInfo {}

export interface LLMWaiting extends WaitingBase, LLMTaskInfo {
    type: "llm";
}

export type ApiWaiting = ImageWaiting | VideoWaiting;
