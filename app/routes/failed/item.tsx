import { IconButton, Tooltip } from "@mui/material";
import InfoOutlineRoundedIcon from "@mui/icons-material/InfoOutlineRounded";
import { useState } from "react";
import StageAction from "~/components/stage_action";
import { stageLabel, TaskRow } from "~/components/task_list";
import type { ApiFailed } from "~/models/failed";
import { stages, type TaskGroup } from "~/models/waiting";
import { ErrorDetailsDialog, RetryDialog } from "./dialog";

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
    const [insert, setInsert] = useState<ApiFailed[]>([]);
    const parts = stages<ApiFailed>(task);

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
            {insert.length > 0 && (
                <RetryDialog
                    parts={insert}
                    onCancel={() => setInsert([])}
                    onSubmitted={(uid) => {
                        setInsert((current) => current.filter((part) => part.uid !== uid));
                        refresh();
                    }}
                />
            )}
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
                        <StageAction
                            action="Retry"
                            parts={parts}
                            lock={lock}
                            onSelect={(part) => setInsert([part])}
                            onRetryAll={setInsert}
                        />
                    </>
                }
            />
        </>
    );
}
