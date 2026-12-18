import { useIsMutating, useQuery } from "@tanstack/react-query";

import { api } from "./api";
import { getLocalStorage } from "./storage";

export interface FunctionHealth {
    ffmpeg: string | null;
    video: string | null;
    image: string | null;
    translator: string | null;
}

interface HealthResponse {
    status: string;
    functions: FunctionHealth;
}

export function useHealthQuery(poll = true) {
    const apiUrl = getLocalStorage("apiUrl", "local");
    return useQuery({
        queryKey: ["health", apiUrl],
        queryFn: ({ signal }) => api.get(`${apiUrl}/health`, { signal }).json<HealthResponse>(),
        enabled: typeof apiUrl === "string",
        refetchInterval: poll ? 3000 : false,
        staleTime: 3000,
        retry: false,
        refetchOnWindowFocus: false,
    });
}

export function useFunctionHealth(): FunctionHealth {
    const { data, isError } = useHealthQuery(false);
    const saving = useIsMutating({ mutationKey: ["translatorSettings"] });
    if (isError || !data?.functions) {
        const reason = isError || data ? "Function status unavailable." : "Checking availability…";
        return { ffmpeg: reason, video: reason, image: reason, translator: reason };
    }
    return saving ? { ...data.functions, translator: "Checking translator…" } : data.functions;
}
