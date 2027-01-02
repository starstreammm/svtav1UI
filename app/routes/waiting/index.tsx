import { Alert, IconButton, Tooltip } from "@mui/material";
import MoveTop from "@mui/icons-material/VerticalAlignTopRounded";
import { memo, useCallback, useState, useRef } from "react";
import { useMutation } from "@tanstack/react-query";
import { DragDropProvider, type BeforeDragStartEvent } from "@dnd-kit/react";
import { isSortable, useSortable } from "@dnd-kit/react/sortable";

import { stages, type ApiWaiting } from "~/models/waiting";
import useLocalStorage from "~/hooks/storage";
import { ForecastTime, formatFinishDate, taskTime } from "~/hooks/task_time";
import { TaskList, TaskRow } from "~/components/task_list";
import StageAction from "~/components/stage_action";
import TaskEditor from "~/insert/task_editor";
import {
    deleteWaitingItem,
    useWaitingList,
    resortWaitingItem,
    type LiveWaiting,
    type WaitingGroup,
} from "./function";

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

function FinishDial({ finish }: { finish: Date }) {
    const minutes = finish.getMinutes() + finish.getSeconds() / 60;
    const hours = (finish.getHours() % 12) + minutes / 60;
    return (
        <svg className="finish-dial" viewBox="-22 -22 44 44" aria-hidden="true" stroke="currentColor">
            {Array.from({ length: 12 }, (_, i) => (
                <path
                    key={i}
                    d={i % 3 === 0 ? "M0 -18v3" : "M0 -18v1.5"}
                    transform={`rotate(${i * 30})`}
                    opacity={i % 3 === 0 ? 0.65 : 0.35}
                />
            ))}
            <path d="M0 0V-9" strokeWidth="2.6" transform={`rotate(${hours * 30})`} />
            <path d="M0 0V-13" strokeWidth="1.8" transform={`rotate(${minutes * 6})`} />
            <path d="M0 4V-15" stroke="#d09f64" transform={`rotate(${finish.getSeconds() * 6})`} />
            <circle r="2" fill="#d09f64" stroke="none" />
        </svg>
    );
}

function QueueFinish({ tasks }: { tasks: WaitingGroup[] }) {
    let latest = 0;
    let incomplete = false;
    for (const task of tasks) {
        for (const part of stages<LiveWaiting>(task)) {
            if (part.estimated_finish)
                latest = Math.max(latest, part.receivedAt + part.estimated_finish * 1000);
            else incomplete = true;
            if (part.type === "whisper_llm") incomplete = true;
        }
    }
    const finish = latest ? new Date(latest) : null;
    return (
        <div className="queue-finish">
            {finish && <FinishDial finish={finish} />}
            <div>
                <div className="finish-label">
                    Estimated finish
                    {finish && incomplete && (
                        <Tooltip describeChild title="Only stages with a known finish time are included.">
                            <span className="finish-partial" tabIndex={0}>
                                Partial
                            </span>
                        </Tooltip>
                    )}
                </div>
                {finish ? (
                    <time dateTime={finish.toISOString()}>
                        <span>{formatFinishDate(finish)}</span>
                        <strong>{taskTime.format(finish)}</strong>
                    </time>
                ) : (
                    <span aria-label="Finish time unavailable">—</span>
                )}
            </div>
        </div>
    );
}

export default function Waiting() {
    return <WaitingQueue translations={false} />;
}

export function WaitingQueue({ translations }: { translations: boolean }) {
    const [scrollTop] = useLocalStorage("scrollTop", true);
    const list = useRef<HTMLDivElement>(null);
    const [dragging, setDragging] = useState<WaitingGroup[] | null>(null);
    const [editing, setEditing] = useState<ApiWaiting | null>(null);
    const { data, isError } = useWaitingList(translations);
    // Freeze drag positions, but continue applying stream events behind the gesture.
    const tasks = dragging ?? data ?? [];
    const remove = useMutation({ mutationFn: deleteWaitingItem });
    const id = translations ? "uid" : "group_uid";
    const { mutate: reorder, isPending } = useMutation({
        mutationFn: resortWaitingItem,
        onSuccess: (_, { last }) => {
            if (last === undefined && scrollTop) {
                const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
                list.current?.scrollTo({ top: 0, behavior: reduced ? "instant" : "smooth" });
            }
        },
    });
    const top = tasks[0]?.[id];
    const moveTop = useCallback(
        (task: WaitingGroup) => reorder({ grouped: !translations, uid: task[id], next: top }),
        [id, reorder, top, translations],
    );

    function move(task: WaitingGroup, index: number) {
        const from = tasks.indexOf(task);
        if (from < 0 || index < 0 || from === index || isPending || tasks[index].pending) return;
        const order = [...tasks];
        order.splice(from, 1);
        order.splice(index, 0, task);
        reorder({
            grouped: !translations,
            uid: task[id],
            last: order[index - 1]?.[id],
            next: order[index + 1]?.pending ? undefined : order[index + 1]?.[id],
        });
    }

    const editor = {
        onCancel: () => setEditing(null),
        onClose: () => setEditing(null),
    };

    return (
        <>
            {editing && <TaskEditor task={editing} {...editor} />}
            <TaskList<LiveWaiting>
                title={translations ? "Translations" : "Waiting"}
                tasks={dragging ?? data}
                filterable={!translations}
                error={isError && !data}
                scrollRef={list}
                summary={
                    isError ? (
                        <Alert severity="warning">Queue disconnected. Reconnecting…</Alert>
                    ) : (
                        <QueueFinish tasks={tasks} />
                    )
                }
            >
                {(visible) => (
                    <DragDropProvider
                        onBeforeDragStart={preserveDragColumns}
                        onDragStart={() => setDragging(tasks)}
                        onDragEnd={({ operation, canceled }) => {
                            setDragging(null);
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
                                onMoveTop={moveTop}
                                onDelete={remove.mutate}
                                first={task === tasks[0]}
                                pending={isPending}
                            />
                        ))}
                    </DragDropProvider>
                )}
            </TaskList>
        </>
    );
}

const SortableWaitingItem = memo(function SortableWaitingItem({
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
    onMoveTop: (task: WaitingGroup) => void;
    onDelete: (task: WaitingGroup) => void;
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
        <ForecastTime value={task.receivedAt}>
            <TaskRow
                ref={ref}
                position={index + 1}
                task={task}
                translationQueue={translations}
                onDelete={() => onDelete(task)}
                actions={
                    !task.pending && (
                        <>
                            <Tooltip title="Move to top">
                                <span>
                                    <IconButton
                                        aria-label="Move to top"
                                        disabled={first || pending}
                                        onClick={() => onMoveTop(task)}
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
        </ForecastTime>
    );
});
