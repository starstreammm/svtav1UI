import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { TranscodeSettings, TranslatorSettings } from "~/models/settings";
import { api } from "~/hooks/api";
import { getLocalStorage } from "~/hooks/storage";
import { pushError } from "~/components/error_popout";


const apiUrl = getLocalStorage("apiUrl", "local");


export async function fetchTranscodeSettings(): Promise<TranscodeSettings> {
    try {
        const res = await api.get(`${apiUrl}/settings/transcode`).json<TranscodeSettings>()
        return res;
    }
    catch (error) {
        pushError(error, "Fetch Transcode settings");
        throw error;
    }
}


async function fetchTranslatorSettings(apiUrl: string): Promise<TranslatorSettings> {
    try {
        const res = await api.get(`${apiUrl}/settings/translator`).json<TranslatorSettings>()
        return res;
    }
    catch (error) {
        pushError(error, "Fetch Translator settings");
        throw error;
    }
}


export async function updateTranscodeSettings(settings: TranscodeSettings): Promise<TranscodeSettings> {
    try {
        const res = await api.post(`${apiUrl}/settings/transcode`, { json: settings }).json<TranscodeSettings>()
        return res;
    }
    catch (error) {
        pushError(error, "Update Transcode settings");
        throw error;
    }
}


async function updateTranslatorSettings(apiUrl: string, settings: TranslatorSettings): Promise<TranslatorSettings> {
    try {
        const res = await api.post(`${apiUrl}/settings/translator`, { json: settings }).json<TranslatorSettings>()
        return res;
    }
    catch (error) {
        pushError(error, "Update Translator settings");
        throw error;
    }
}

export function useTranslatorSettings() {
    const url = getLocalStorage("apiUrl", "local");
    const apiUrl = typeof url === "string" ? url : "";
    const queryClient = useQueryClient();
    const queryKey = ["translatorSettings", apiUrl];
    const query = useQuery({
        queryKey,
        queryFn: () => fetchTranslatorSettings(apiUrl),
        enabled: Boolean(apiUrl),
        retry: false,
    });
    const save = useMutation({
        mutationKey: queryKey,
        scope: { id: `translatorSettings:${apiUrl}` },
        mutationFn: (settings: TranslatorSettings) => updateTranslatorSettings(apiUrl, settings),
        onSuccess: (settings) => queryClient.setQueryData(queryKey, settings),
        onSettled: () => queryClient.invalidateQueries({ queryKey: ["health", apiUrl] }),
    });
    return {
        config: save.isPending ? save.variables : query.data,
        update: save.mutate,
        isError: query.isError,
    };
}

export async function fetchBackendVersion(): Promise<string> {
    try {
        const res = await api.get(`${apiUrl}/settings/version`).json<string>();
        return res;
    }
    catch (error) {
        pushError(error, "Fetch backend version");
        throw error;
    }
}