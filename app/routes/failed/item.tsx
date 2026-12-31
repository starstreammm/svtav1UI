import { IconButton, Tooltip } from "@mui/material";
import InfoOutlineRoundedIcon from "@mui/icons-material/InfoOutlineRounded";
import { useState } from "react";
import StageAction from "~/components/stage_action";
import { stageLabel, TaskRow } from "~/components/task_list";
import type { ApiFailed } from "~/models/failed";
import { stages, type TaskGroup } from "~/models/waiting";
import TaskEditor from "~/insert/task_editor";
import { ErrorDetailsDialog } from "./dialog";

export default function FailedItem({
    task,
    lock,
    onDelete,
    refresh,
}: {
    task: TaskGroup<ApiFailed>;
    lock: (part: ApiFailed) => string | null;
    onDelete: () => void;
    refresh: () => void;
}) {
    const [error, setError] = useState(false);
    const [insert, setInsert] = useState<ApiFailed | null>(null);
    const parts = stages<ApiFailed>(task);

    const retry = {
        onCancel: () => setInsert(null),
        onClose: () => {
            setInsert(null);
            if (insert?.linked) refresh();
            else onDelete();
        },
    };

    return (
        <>
            {error && (
                <ErrorDetailsDialog
                    onClose={() => setError(false)}
                    errors={parts.flatMap((part) =>
                        part.error.map((message, index) => ({
                            stage: stageLabel(part),
                            attempt: index + 1,
                            message,
                        })),
                    )}
                />
            )}
            {insert && <TaskEditor task={insert} {...retry} />}
            <TaskRow
                task={task}
                onDelete={onDelete}
                actions={
                    <>
                        <Tooltip title="Error details">
                            <IconButton aria-label="Error details" onClick={() => setError(true)}>
                                <InfoOutlineRoundedIcon />
                            </IconButton>
                        </Tooltip>
                        <StageAction action="Retry" parts={parts} lock={lock} onSelect={setInsert} />
                    </>
                }
            />
        </>
    );
}
