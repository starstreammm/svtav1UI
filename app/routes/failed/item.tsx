import { IconButton, Tooltip } from "@mui/material";
import InfoOutlineRoundedIcon from "@mui/icons-material/InfoOutlineRounded";
import ReplayRoundedIcon from "@mui/icons-material/ReplayRounded";
import { useState } from "react";
import { TaskRow, TaskDialog } from "~/components/task_list";
import type { ApiFailed } from "~/models/failed";
import { WaitingDetails } from "~/routes/waiting/details";
import VideoInsert from "~/insert/video";
import ImageInsert from "~/insert/image";
import LLMInsert from "~/insert/llm";
import { ErrorDetailsDialog } from "./dialog";

export default function FailedItem({
    task,
    lock,
    onDelete,
}: {
    task: ApiFailed;
    lock: string | null;
    onDelete: () => void;
}) {
    const [error, setError] = useState<boolean>(false);
    const [insert, setInsert] = useState<boolean>(false);
    const [details, setDetails] = useState(false);

    const retry = {
        onCancel: () => setInsert(false),
        onClose: () => {
            setInsert(false);
            onDelete();
        },
    };

    return (
        <>
            {error && <ErrorDetailsDialog onClose={() => setError(false)} errors={task.error} />}
            {insert &&
                (task.type === "photo" ? (
                    <ImageInsert retry_task={task} {...retry} />
                ) : task.type === "llm" ? (
                    <LLMInsert retry_task={task} {...retry} />
                ) : (
                    <VideoInsert retry_task={task} {...retry} />
                ))}
            <TaskRow
                task={task}
                onOpen={() => setDetails(true)}
                onDelete={onDelete}
                actions={
                    <>
                        <Tooltip title="Error details">
                            <IconButton aria-label="Error details" onClick={() => setError(true)}>
                                <InfoOutlineRoundedIcon />
                            </IconButton>
                        </Tooltip>
                        <Tooltip title={lock ?? "Retry task"}>
                            <span>
                                <IconButton
                                    disabled={lock !== null}
                                    aria-label="Retry task"
                                    onClick={() => setInsert(true)}
                                >
                                    <ReplayRoundedIcon />
                                </IconButton>
                            </span>
                        </Tooltip>
                    </>
                }
            />
            {details && (
                <TaskDialog task={task} onClose={() => setDetails(false)}>
                    <WaitingDetails task={task} />
                </TaskDialog>
            )}
        </>
    );
}
