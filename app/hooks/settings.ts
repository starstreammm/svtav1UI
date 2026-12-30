import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SystemSettings, TranscodeSettings, TranslatorSettings } from "~/models/settings";
import { api } from "~/hooks/api";
import { pushError } from "~/components/error_popout";

type Settings = { system: SystemSettings; transcode: TranscodeSettings; translator: TranslatorSettings };

async function fetchSettings<K extends keyof Settings>(name: K) {
    try {
        return await api.get(`settings/${name}`).json<Settings[K]>();
    } catch (error) {
        pushError(error, `Fetch ${name} settings`);
        throw error;
    }
}

// A draft belongs to one editor. Never save it back to the global defaults.
export function useTaskSettings(initial?: TranscodeSettings) {
    const [draft, setSettings] = useState(initial);
    const { data, isError, refetch } = useQuery({
        queryKey: ["taskTranscodeSettings"],
        queryFn: () => fetchSettings("transcode"),
        enabled: !initial,
        staleTime: Infinity,
        gcTime: 0,
        retry: false,
    });
    return {
        settings: draft ?? data,
        setSettings,
        isError,
        reset: async () => {
            const result = await refetch();
            if (result.isSuccess) setSettings(result.data);
        },
    };
}

export function useSettings<K extends keyof Settings>(name: K) {
    const client = useQueryClient();
    const id = `${name}Settings`;
    const queryKey = [id];
    const query = useQuery({
        queryKey,
        queryFn: () => fetchSettings(name),
        retry: false,
    });
    const save = useMutation({
        mutationKey: queryKey,
        scope: { id },
        mutationFn: (settings: Settings[K]) =>
            api.post(`settings/${name}`, { json: settings }).json<Settings[K]>(),
        onSuccess: (settings) => client.setQueryData(queryKey, settings),
        onError: (error) => pushError(error, `Update ${name} settings`),
        onSettled: () => {
            if (name === "translator") return client.invalidateQueries({ queryKey: ["health"] });
        },
    });
    return {
        config: save.isPending ? save.variables : query.data,
        update: save.mutate,
        isError: query.isError,
    };
}
