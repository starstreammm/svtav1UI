import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { pushError } from "~/components/error_popout";
import type { ApiCompleted } from "~/models/completed";
import type { ApiFailed } from "~/models/failed";
import { api } from "./api";

export type History = { completed: ApiCompleted; failed: ApiFailed };

export function useHistory<K extends keyof History>(state: K) {
    const client = useQueryClient();
    const path = `task/${state}`;
    const queryKey = [path];
    const refresh = () => client.invalidateQueries({ queryKey });
    const query = useQuery({
        queryKey,
        queryFn: ({ signal }) => api.get(path, { signal }).json<History[K][]>(),
        retry: false,
        refetchOnWindowFocus: false,
    });
    const remove = useMutation({
        mutationFn: (uid: number) => api.post(`${path}/delete`, { searchParams: { uid } }),
        onSuccess: refresh,
        onError: (error) => pushError(error, `Delete ${state} task`),
    });
    const clear = useMutation({
        mutationFn: () => api.post(`${path}/clear`),
        onSuccess: refresh,
        onError: (error) => pushError(error, `Clear ${state} tasks`),
    });
    return { tasks: query.data, isError: query.isError, remove, clear };
}
