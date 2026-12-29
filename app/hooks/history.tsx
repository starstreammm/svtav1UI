import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ConfirmButton } from "~/components/action_dialog";
import { pushError } from "~/components/error_popout";
import type { ApiCompleted } from "~/models/completed";
import type { ApiFailed } from "~/models/failed";
import { api } from "./api";

type History = { completed: ApiCompleted[]; failed: ApiFailed[] };

export function useHistory<K extends keyof History>(state: K) {
    return useQuery({
        queryKey: [`task/${state}`],
        queryFn: ({ signal }) => api.get(`task/${state}`, { signal }).json<History[K]>(),
        retry: false,
        refetchOnWindowFocus: false,
    });
}

export function useDeleteHistory(state: keyof History) {
    const client = useQueryClient();
    const path = `task/${state}`;
    return useMutation({
        mutationFn: (uid: number) => api.post(`${path}/delete`, { searchParams: { uid } }),
        onSuccess: () => client.invalidateQueries({ queryKey: [path] }),
        onError: (error) => pushError(error, `Delete ${state} task`),
    });
}

export function ClearHistoryButton({ state }: { state: keyof History }) {
    const client = useQueryClient();
    const path = `task/${state}`;
    const clear = useMutation({
        mutationFn: () => api.post(`${path}/clear`),
        onSuccess: () => client.invalidateQueries({ queryKey: [path] }),
        onError: (error) => pushError(error, `Clear ${state} tasks`),
    });

    return (
        <ConfirmButton
            variant="contained"
            disabled={clear.isPending}
            question={`Clear all ${state} tasks from history? Files will not be deleted.`}
            onConfirm={() => clear.mutate()}
        >
            Clear List
        </ConfirmButton>
    );
}
