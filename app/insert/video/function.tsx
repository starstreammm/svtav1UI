import type { VideoInfo, VideoTaskInfo, VideoTranscodeArgs } from "~/models/task";
import type { VideoResponse } from "../models";
import { getLocalStorage } from "~/hooks/storage";
import { api } from "~/hooks/api";
import type { FunctionHealth } from "~/hooks/health";
import { pushError } from "~/components/error_popout";

const apiUrl = getLocalStorage("apiUrl", "local");


export function videoTaskLock(health: FunctionHealth, args: VideoTranscodeArgs[]) {
    if (args.some(task => task.video_br <= 0 && !task.subtitle)) {
        return "Select a subtitle language or enable video encoding.";
    }
    if (args.some(task => task.video_br > 0) && health.video) return health.video;
    return health.ffmpeg ?? (args.some(task => task.subtitle || task.tran) ? health.translator : null);
}

export async function submitTask(task: VideoTaskInfo, priority: boolean, update?: number) {
    try {
        await api.post(`${apiUrl}/task/submit`, {
            json: task,
            searchParams: { priority, update },
            timeout: 1 * 60 * 1000, // 1 minutes
        });
    }
    catch (error) {
        pushError(error, "Submit task");
        throw error;
    }
}

export async function fetchTaskInfo(path: string): Promise<VideoResponse> {
    try {
        const res = await api.get(`${apiUrl}/task/spawn`, {
            searchParams: { path: path },
        }).json<VideoResponse>();
        return res;
    }
    catch (error) {
        pushError(error, "Fetch task info");
        throw error;
    }
}

export async function fetchBatchTaskInfo(path: string, abortController: AbortController): Promise<VideoResponse[]> {
    try {
        const res = await api.get(`${apiUrl}/task/spawn/batch`, {
            searchParams: { path, type: "video" },
            timeout: 18 * 60 * 1000, // 18 minutes
            signal: abortController.signal,
        }).json<VideoResponse[]>();
        return res;
    }
    catch (error) {
        pushError(error, "Fetch batch task info");
        throw error;
    }
}


export async function fetchMultiTaskInfo(files: VideoInfo[]): Promise<VideoTranscodeArgs> {
    try {
        const res = await api.post(`${apiUrl}/task/spwan/multi`, { json: files }).json<VideoTranscodeArgs>();
        return res;
    }
    catch (error) {
        pushError(error, "Fetch multi task info");
        throw error;
    }
}
