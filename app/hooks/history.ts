import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { pushError } from "~/components/error_popout";
import type { ApiCompleted } from "~/models/completed";
import type { ApiFailed } from "~/models/failed";
import { stageIds, type TaskGroup } from "~/models/waiting";
import { api } from "./api";

export type History = { completed: ApiCompleted; failed: ApiFailed };

export function useHistory<K extends keyof History>(state: K) {
    const client = useQueryClient();
    const path = `task/${state}`;
    const queryKey = [path];
    const refresh = () => client.invalidateQueries({ queryKey });
    const query = useQuery({
        queryKey,
        queryFn: ({ signal }) =>
            api.get(path, { signal, searchParams: { grouped: true } }).json<TaskGroup<History[K]>[]>(),
        retry: false,
        refetchInterval: 5000,
        refetchOnWindowFocus: false,
    });
    const remove = useMutation({
        mutationFn: (task: TaskGroup<History[K]>) =>
            api.post(`${path}/delete`, { searchParams: stageIds(task) }),
        onSuccess: refresh,
        onError: (error) => pushError(error, `Delete ${state} task`),
    });
    const clear = useMutation({
        mutationFn: () => api.post(`${path}/clear`),
        onSuccess: refresh,
        onError: (error) => pushError(error, `Clear ${state} tasks`),
    });
    return { tasks: query.data, isError: query.isError, remove, clear, refresh };
}
