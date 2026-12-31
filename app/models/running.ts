import type { TaskInfo } from "./task";

export interface ApiRunning {
    uid: number;
    group_uid: number;
    type: TaskInfo["type"];
    kind: "video" | "photo" | "whisper" | "llm";
    phase: ApiRunning["kind"] | "checking" | "audio" | "publishing";
    device: string;
    worker_name: string;
    dispatch_eta: number | null;
    retry: number;
    error: string[];
    progress: number;
    elapsed: number;
    eta: number;
    suspended: boolean;
    detail: string;
    inputs: string[];
    photo_folder: string | null;
    media_seconds: number | null;
    metrics: Partial<
        Record<
            | "frame"
            | "fps"
            | "stream_0_0_q"
            | "bitrate"
            | "total_size"
            | "dup_frames"
            | "drop_frames"
            | "speed",
            string
        >
    >;
}
