import type { Execution } from "./waiting";
import type { TaskInfo } from "./task";

interface FailedBase extends Execution {
    error: string[];
    time: string;
}

export type ApiFailed = FailedBase & TaskInfo;
