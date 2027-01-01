import { pushError } from "~/components/error_popout";
import { api } from "~/hooks/api";
import type { ImageInfo, ImageTaskInfo, VideoTaskInfo, VideoTranscodeArgs } from "~/models/task";
import type { VideoResponse } from "./models";

type ProbeResult = { image: ImageInfo; video: VideoResponse };

export function formatTimestamp(seconds: number) {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor(seconds / 60) % 60;
    return [hours, minutes, Math.floor(seconds) % 60].map((part) => String(part).padStart(2, "0")).join(":");
}

export function dynamicRange(transfer: string) {
    return /smpte2084|arib-std-b67|smpte428|pq|hlg|^(16|17|18)$/i.test(transfer) ? "HDR" : "SDR";
}

export function outputColor(zscale: string) {
    // Read destination values, not the inferred *in defaults from the probe.
    const color = new URLSearchParams(zscale.replace(/^zscale=/, "").replaceAll(":", "&"));
    return {
        matrix: color.get("matrix") ?? color.get("m"),
        transfer: color.get("transfer") ?? color.get("t"),
        primaries: color.get("primaries") ?? color.get("p"),
    };
}

export function videoRates(args: VideoTranscodeArgs, maxBitrate: number) {
    // Match the worker's video ceiling and AAC floor.
    return {
        video: `${Math.min(args.video_br / 1e6, maxBitrate).toFixed(2)} Mbps`,
        audio: `${(Math.max(args.audio_br, 128000) / 1000).toFixed(2)} kbps`,
    };
}

export async function probeInputs<K extends keyof ProbeResult>(
    type: K,
    paths: string | string[],
    signal: AbortSignal,
): Promise<ProbeResult[K][]> {
    if (typeof paths === "string") {
        try {
            return await api
                .get("task/spawn/batch", {
                    searchParams: { path: paths, type },
                    timeout: 18 * 60_000,
                    signal,
                })
                .json<ProbeResult[K][]>();
        } catch (error) {
            pushError(error, "Fetch batch task info");
            throw error;
        }
    }

    const results = await Promise.allSettled(
        [...new Set(paths)].map((path) =>
            api
                .get("task/spawn", {
                    searchParams: { path },
                    ...(type === "image" ? { timeout: 18 * 60_000 } : {}),
                    signal,
                })
                .json<ProbeResult[K]>(),
        ),
    );
    const files: ProbeResult[K][] = [];
    for (const result of results) {
        if (result.status === "fulfilled") files.push(result.value);
        else pushError(result.reason, "Fetch task info");
    }
    return files;
}

export async function submitTask(
    task: ImageTaskInfo | VideoTaskInfo,
    priority: boolean,
    update?: number,
    signal?: AbortSignal,
    retry_uid?: number,
) {
    try {
        await api.post("task/submit", {
            json: task,
            searchParams: { priority, update, retry_uid },
            timeout: "crf" in task.args ? 3 * 60_000 : 60_000,
            signal,
        });
    } catch (error) {
        pushError(error, "Submit task");
        throw error;
    }
}
