import { useIsMutating, useQuery } from "@tanstack/react-query";

import { api } from "./api";

export interface FunctionHealth {
    ffmpeg: string | null;
    video: string | null;
    image: string | null;
    whisper: string | null;
    translator: string | null;
    auto_translator: string | null;
}

interface Worker {
    id: string;
    name: string;
    online: boolean;
    paused: boolean;
}

export interface LLMWorker extends Worker {
    model: string;
    virtual: boolean;
}

export interface MediaWorker extends Worker {
    kinds: ("video" | "photo" | "whisper")[];
}

interface HealthResponse {
    status: string;
    closing: boolean;
    manual_stop: string[];
    active: ("video" | "photo" | "whisper" | "llm")[];
    functions: FunctionHealth;
    media_workers: MediaWorker[];
    llm_default: string | null;
    llm_workers: LLMWorker[];
}

export function mediaWorkerLock(
    workers: MediaWorker[] | undefined,
    kind: MediaWorker["kinds"][number],
    id: string | null,
) {
    if (id && workers && !workers.some((worker) => worker.id === id && worker.kinds.includes(kind))) {
        return kind === "whisper" ? "Choose another Whisper worker." : "Choose another transcode worker.";
    }
    return null;
}

export function useHealthQuery(poll = true) {
    return useQuery({
        queryKey: ["health"],
        queryFn: ({ signal }) => api.get("health", { signal }).json<HealthResponse>(),
        refetchInterval: poll ? 3000 : false,
        staleTime: 3000,
        retry: false,
        refetchOnWindowFocus: false,
    });
}

export function useFunctionHealth(activeOnly = false): FunctionHealth {
    const { data, isError } = useHealthQuery(false);
    const saving = useIsMutating({ mutationKey: ["translatorSettings"] });
    if (isError || !data?.functions) {
        const reason = isError || data ? "Function status unavailable." : "Checking availability…";
        return {
            ffmpeg: reason,
            video: reason,
            image: reason,
            whisper: reason,
            translator: reason,
            auto_translator: reason,
        };
    }
    const health = { ...data.functions };
    if (activeOnly) {
        if (!data.active.includes("video")) health.video ??= "Connect or resume an SVT-AV1 worker.";
        if (!data.active.includes("photo")) health.image ??= "Connect or resume an SVT-AV1 worker.";
        if (!data.active.includes("whisper")) health.whisper ??= "Connect or resume a Whisper worker.";
    }
    if (saving) {
        health.translator = health.auto_translator = "Checking translator…";
    }
    return health;
}
