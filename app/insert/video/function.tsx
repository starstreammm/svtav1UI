import type { VideoInfo, VideoTaskInfo, VideoTranscodeArgs } from "~/models/task";
import { api } from "~/hooks/api";
import type { FunctionHealth } from "~/hooks/health";
import { pushError } from "~/components/error_popout";

export function videoType(args: VideoTranscodeArgs, onlySubtitle: boolean): VideoTaskInfo["type"] {
    if (onlySubtitle) return args.tran ? "whisper_llm" : "whisper";
    if (!args.subtitle) return "video";
    return args.tran ? "whisper_video_llm" : "whisper_video";
}

export function videoTaskLock(health: FunctionHealth, args: VideoTranscodeArgs[], onlySubtitle: boolean) {
    if (onlySubtitle && args.some((task) => !task.subtitle)) {
        return "Select a subtitle language or enable video encoding.";
    }
    if (!onlySubtitle && args.some((task) => task.video_br <= 0)) return "Set a positive video bitrate.";
    if (!onlySubtitle && health.video) return health.video;
    if (args.some((task) => task.subtitle) && health.whisper) return health.whisper;
    return health.ffmpeg ?? (args.some((task) => task.tran) ? health.auto_translator : null);
}

export async function fetchMultiTaskInfo(files: VideoInfo[]): Promise<VideoTranscodeArgs> {
    try {
        return await api.post("task/spwan/multi", { json: files }).json<VideoTranscodeArgs>();
    } catch (error) {
        pushError(error, "Fetch multi task info");
        throw error;
    }
}
