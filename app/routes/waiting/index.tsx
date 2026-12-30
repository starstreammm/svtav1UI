import { FormControlLabel, IconButton, Switch, Tooltip } from "@mui/material";
import Edit from "@mui/icons-material/EditRounded";
import MoveTop from "@mui/icons-material/VerticalAlignTopRounded";
import { useState, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { DragDropProvider } from "@dnd-kit/react";
import { isSortable, useSortable } from "@dnd-kit/react/sortable";

import type { ApiWaiting, LLMWaiting } from "~/models/waiting";
import useLocalStorage from "~/hooks/storage";
import { TaskDialog, TaskList, TaskRow } from "~/components/task_list";
import TaskDetails from "~/components/task_details";
import ImageInsert from "~/insert/image";
import VideoInsert from "~/insert/video";
import LLMInsert from "~/insert/llm";
import { deleteWaitingItem, fetchWaitingList, resortWaitingItem } from "./function";

type WaitingTask = ApiWaiting | LLMWaiting;

export default function Waiting() {
    return <WaitingQueue translations={false} />;
}

export function WaitingQueue({ translations }: { translations: boolean }) {
    const [scrollTop, setScrollTop] = useLocalStorage("scrollTop", true);
    const list = useRef<HTMLDivElement>(null);
    const client = useQueryClient();
    const [dragging, setDragging] = useState(false);
    const [editing, setEditing] = useState<WaitingTask | null>(null);
    const [details, setDetails] = useState<{ task: WaitingTask; position: number } | null>(null);
    const path = translations ? "task/waiting/llm" : "task/waiting";
    const queryKey = [path];
    const { data, isError, refetch } = useQuery<WaitingTask[]>({
        queryKey,
        queryFn: () => fetchWaitingList(path),
        enabled: !editing && !dragging,
        refetchInterval: 5000,
        retry: false,
    });
    const tasks = data ?? [];
    const remove = useMutation({ mutationFn: deleteWaitingItem, onSettled: () => refetch() });
    const reorder = useMutation({
        mutationFn: ({ order, index }: { order: WaitingTask[]; index: number }) =>
            resortWaitingItem({
                uid: order[index].uid,
                last: order[index - 1]?.uid,
                next: order[index + 1]?.uid,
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

    function move(task: WaitingTask, index: number) {
        const from = tasks.indexOf(task);
        if (from < 0 || index < 0 || from === index || reorder.isPending) return;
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
        <>
            {editing &&
                (editing.type === "llm" ? (
                    <LLMInsert edit_task={editing} {...editor} />
                ) : editing.type === "photo" ? (
                    <ImageInsert edit_task={editing} {...editor} />
                ) : (
                    <VideoInsert edit_task={editing} {...editor} />
                ))}
            {details && (
                <TaskDialog task={details.task} position={details.position} onClose={() => setDetails(null)}>
                    <TaskDetails task={details.task} />
                </TaskDialog>
            )}
            <TaskList
                title={translations ? "Translations" : "Waiting"}
                tasks={data}
                filterable={!translations}
                error={isError}
                scrollRef={list}
                controls={
                    <FormControlLabel
                        label="Scroll to top"
                        control={<Switch checked={scrollTop} onChange={(_, value) => setScrollTop(value)} />}
                    />
                }
            >
                {(visible) => (
                    <DragDropProvider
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
                                key={task.uid}
                                task={task}
                                index={index}
                                onOpen={() => setDetails({ task, position: index + 1 })}
                                onEdit={() => setEditing(task)}
                                onMoveTop={() => move(task, 0)}
                                onDelete={() => remove.mutate(task.uid)}
                                first={task === tasks[0]}
                                pending={reorder.isPending}
                            />
                        ))}
                    </DragDropProvider>
                )}
            </TaskList>
        </>
    );
}

function SortableWaitingItem({
    task,
    index,
    onOpen,
    onEdit,
    onMoveTop,
    onDelete,
    first,
    pending,
}: {
    task: WaitingTask;
    index: number;
    onOpen: () => void;
    onEdit: () => void;
    onMoveTop: () => void;
    onDelete: () => void;
    first: boolean;
    pending: boolean;
}) {
    const { ref } = useSortable({ id: task.uid, index, disabled: pending });
    return (
        <TaskRow
            ref={ref}
            position={index + 1}
            task={task}
            onOpen={onOpen}
            onDelete={onDelete}
            actions={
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
                    <Tooltip title="Edit task">
                        <IconButton aria-label="Edit task" onClick={onEdit}>
                            <Edit />
                        </IconButton>
                    </Tooltip>
                </>
            }
        />
    );
}
