import { IconButton, Tooltip, Typography } from "@mui/material";
import MoveTop from "@mui/icons-material/VerticalAlignTopRounded";
import { useState, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { DragDropProvider, type BeforeDragStartEvent } from "@dnd-kit/react";
import { isSortable, useSortable } from "@dnd-kit/react/sortable";

import { stages, type ApiWaiting, type TaskGroup } from "~/models/waiting";
import useLocalStorage from "~/hooks/storage";
import { useTaskDate, WaitingClock } from "~/hooks/task_time";
import { TaskList, TaskRow } from "~/components/task_list";
import StageAction from "~/components/stage_action";
import TaskEditor from "~/insert/task_editor";
import { deleteWaitingItem, fetchWaitingList, resortWaitingItem } from "./function";

type WaitingGroup = TaskGroup<ApiWaiting>;

function preserveDragColumns({ operation }: BeforeDragStartEvent) {
    const row = operation.source?.element;
    if (!(row instanceof HTMLElement) || !row.parentElement) return;

    // Fixed drag feedback loses subgrid. The outer tracks already include the row's padding.
    const columns = getComputedStyle(row.parentElement).gridTemplateColumns.split(" ");
    const { paddingInlineStart, paddingInlineEnd } = getComputedStyle(row);
    const last = columns.length - 1;
    columns[0] = `calc(${columns[0]} - ${paddingInlineStart})`;
    columns[last] = `calc(${columns[last]} - ${paddingInlineEnd})`;
    row.style.setProperty("--task-drag-columns", columns.join(" "));
}

function QueueFinish({ tasks }: { tasks: WaitingGroup[] }) {
    let latest = 0;
    let incomplete = false;
    for (const task of tasks) {
        for (const part of stages<ApiWaiting>(task)) {
            if (part.estimated_finish) latest = Math.max(latest, part.estimated_finish);
            else incomplete = true;
            if (part.type === "whisper_llm") incomplete = true;
        }
    }
    const finish = useTaskDate(latest);
    return (
        <Typography
            variant="body2"
            color="text.secondary"
            sx={{ ml: "auto", textAlign: "right", minWidth: 0 }}
        >
            Estimated finish:{" "}
            <span className="numeric">
                {finish?.toLocaleString(undefined, { dateStyle: "short", timeStyle: "medium" }) ?? "—"}
            </span>
            {latest > 0 && incomplete && " (partial)"}
        </Typography>
    );
}

export default function Waiting() {
    return <WaitingQueue translations={false} />;
}

export function WaitingQueue({ translations }: { translations: boolean }) {
    const [scrollTop] = useLocalStorage("scrollTop", true);
    const list = useRef<HTMLDivElement>(null);
    const client = useQueryClient();
    const [dragging, setDragging] = useState(false);
    const [editing, setEditing] = useState<ApiWaiting | null>(null);
    const path = translations ? "task/waiting/llm" : "task/waiting";
    const queryKey = [path];
    const { data, isError, refetch } = useQuery({
        queryKey,
        queryFn: () => fetchWaitingList(path),
        enabled: !editing && !dragging,
        refetchInterval: 5000,
        retry: false,
    });
    const tasks = data ?? [];
    const remove = useMutation({ mutationFn: deleteWaitingItem, onSettled: () => refetch() });
    const id = translations ? "uid" : "group_uid";
    const reorder = useMutation({
        mutationFn: ({ order, index }: { order: WaitingGroup[]; index: number }) =>
            resortWaitingItem({
                grouped: !translations,
                uid: order[index][id],
                last: order[index - 1]?.[id],
                next: order[index + 1]?.pending ? undefined : order[index + 1]?.[id],
            }),
        onSuccess: (_, { order, index }) => {
            client.setQueryData(queryKey, order);
            if (index === 0 && scrollTop) {
                const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
                list.current?.scrollTo({ top: 0, behavior: reduced ? "instant" : "smooth" });
            }
        },
        onSettled: () => refetch(),
    });

    function move(task: WaitingGroup, index: number) {
        const from = tasks.indexOf(task);
        if (from < 0 || index < 0 || from === index || reorder.isPending || tasks[index].pending) return;
        const order = [...tasks];
        order.splice(from, 1);
        order.splice(index, 0, task);
        reorder.mutate({ order, index });
    }

    const editor = {
        onCancel: () => setEditing(null),
        onClose: () => {
            setEditing(null);
            refetch();
        },
    };

    return (
        <WaitingClock>
            {editing && <TaskEditor task={editing} {...editor} />}
            <TaskList<ApiWaiting>
                title={translations ? "Translations" : "Waiting"}
                tasks={data}
                filterable={!translations}
                error={isError}
                scrollRef={list}
                summary={<QueueFinish tasks={tasks} />}
            >
                {(visible) => (
                    <DragDropProvider
                        onBeforeDragStart={preserveDragColumns}
                        onDragStart={() => setDragging(true)}
                        onDragEnd={({ operation, canceled }) => {
                            setDragging(false);
                            const { source } = operation;
                            if (canceled || !isSortable(source) || source.index === source.initialIndex)
                                return;
                            move(visible[source.initialIndex], tasks.indexOf(visible[source.index]));
                        }}
                    >
                        {visible.map((task, index) => (
                            <SortableWaitingItem
                                key={task[id]}
                                task={task}
                                translations={translations}
                                index={index}
                                onEdit={setEditing}
                                onMoveTop={() => move(task, 0)}
                                onDelete={() => remove.mutate(task)}
                                first={task === tasks[0]}
                                pending={reorder.isPending}
                            />
                        ))}
                    </DragDropProvider>
                )}
            </TaskList>
        </WaitingClock>
    );
}

function SortableWaitingItem({
    task,
    translations,
    index,
    onEdit,
    onMoveTop,
    onDelete,
    first,
    pending,
}: {
    task: WaitingGroup;
    translations: boolean;
    index: number;
    onEdit: (task: ApiWaiting) => void;
    onMoveTop: () => void;
    onDelete: () => void;
    first: boolean;
    pending: boolean;
}) {
    const { ref } = useSortable({
        id: translations ? task.uid : task.group_uid,
        index,
        disabled: pending || !!task.pending,
    });
    const editable = stages<ApiWaiting>(task).filter((part) => !part.pending);
    return (
        <TaskRow
            ref={ref}
            position={index + 1}
            task={task}
            translationQueue={translations}
            onDelete={onDelete}
            actions={
                !task.pending && (
                    <>
                        <Tooltip title="Move to top">
                            <span>
                                <IconButton
                                    aria-label="Move to top"
                                    disabled={first || pending}
                                    onClick={onMoveTop}
                                >
                                    <MoveTop />
                                </IconButton>
                            </span>
                        </Tooltip>
                        <StageAction action="Edit" parts={editable} onSelect={onEdit} />
                    </>
                )
            }
        />
    );
}
