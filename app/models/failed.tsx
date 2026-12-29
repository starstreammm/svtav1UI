import type { Execution } from "./waiting";
import type { ImageTaskInfo, LLMTaskInfo, VideoTaskInfo } from "./task";

interface FailedBase extends Execution {
    error: string[];
    time: string;
}

export type ApiFailed = FailedBase & (VideoTaskInfo | ImageTaskInfo | (LLMTaskInfo & { type: "llm" }));
