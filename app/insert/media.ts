import { pushError } from "~/components/error_popout";
import { api } from "~/hooks/api";
import type { ImageInfo, ImageTaskInfo, VideoTaskInfo } from "~/models/task";
import type { VideoResponse } from "./models";

type ProbeResult = { image: ImageInfo; video: VideoResponse };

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
