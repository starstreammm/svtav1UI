import type { Execution } from "./waiting";
import type { TaskInfo } from "./task";

interface FailedBase extends Execution {
    kind: "video" | "photo" | "whisper" | "llm";
    error: string[];
    time: string;
}

export type ApiFailed = FailedBase & TaskInfo;
