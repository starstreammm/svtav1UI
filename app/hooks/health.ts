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

interface HealthResponse {
    status: string;
    active: ("video" | "photo" | "whisper" | "llm")[];
    functions: FunctionHealth;
    llm_default: string | null;
    llm_workers: {
        id: string;
        name: string;
        model: string;
        virtual: boolean;
        paused: boolean;
        online: boolean;
    }[];
}

export type LLMWorker = HealthResponse["llm_workers"][number];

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
