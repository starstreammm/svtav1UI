import { TableRow, TableCell, IconButton, Tooltip } from "@mui/material";
import DeleteRoundedIcon from '@mui/icons-material/DeleteRounded';
import InfoOutlineRoundedIcon from '@mui/icons-material/InfoOutlineRounded';
import ReplayRoundedIcon from '@mui/icons-material/ReplayRounded';
import ExpandLessRoundedIcon from '@mui/icons-material/ExpandLessRounded';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';

import { useState } from "react";
import type { ApiFailed, ImageFailed, LLMFailed, VideoFailed } from "~/models/failed";
import { ImageWaitingDetails, VideoWaitingDetails } from "~/routes/waiting/details";
import { LLMCompletedDetails } from "~/routes/completed/details";
import VideoInsert from "~/insert/video";
import ImageInsert from "~/insert/image";
import LLMInsert from "~/insert/llm";
import { ErrorDetailsDialog } from "./dialog";
import { deleteFailedTask } from "./function";



interface RetryProps {
    lock: string | null;
    onDelete: () => void;
}

function FailedItemBase({ task, input, InsertDialog, lock, onDelete }: RetryProps & {
    task: ApiFailed;
    input: string;
    InsertDialog: React.ComponentType<{ retry_task: any, onClose: () => void, onCancel: () => void }>;
}) {
    const [error, setError] = useState<boolean>(false);
    const [insert, setInsert] = useState<boolean>(false);
    const [extend, setExtend] = useState<boolean>(false);

    return (
        <>
            {error &&
                <ErrorDetailsDialog
                    onClose={() => setError(false)}
                    errors={task.error}
                    commands={task.type === "llm" ? undefined : task.ffmpeg_commands}
                />
            }
            {insert &&
                <InsertDialog
                    retry_task={task}
                    onClose={() => {
                        setInsert(false);
                        onDelete();
                        deleteFailedTask(task.uid);
                    }}
                    onCancel={() => setInsert(false)}
                />
            }
            <TableRow onClick={() => setExtend((prev) => !prev)}>
                <TableCell className="col-1">{input}</TableCell>
                <TableCell className="col-2">{task.output}</TableCell>
                <TableCell className="no-wrap">{new Date(task.time).toLocaleString()}</TableCell>
                <TableCell className="no-wrap">
                    <IconButton aria-label="Error details" onClick={(event) => {
                        event.stopPropagation();
                        setError(true);
                    }}>
                        <InfoOutlineRoundedIcon />
                    </IconButton>
                    <Tooltip title={lock ?? "Retry task"}>
                        <span>
                            <IconButton disabled={lock !== null} aria-label="Retry task" onClick={(event) => {
                                event.stopPropagation();
                                setInsert(true);
                            }}>
                                <ReplayRoundedIcon />
                            </IconButton>
                        </span>
                    </Tooltip>
                    <IconButton onClick={() => {
                        onDelete();
                        deleteFailedTask(task.uid);
                    }}>
                        <DeleteRoundedIcon color='error' />
                    </IconButton>
                    {extend ? <ExpandLessRoundedIcon /> : <ExpandMoreRoundedIcon />}
                </TableCell>
            </TableRow>
            {task.type === "image" && <ImageWaitingDetails task={task} extend={extend} colSpan={4} />}
            {task.type === "video" && <VideoWaitingDetails task={task} extend={extend} colSpan={4} />}
            {task.type === "llm" && <LLMCompletedDetails task={task} extend={extend} colSpan={4} />}
        </>
    );
}


export function VideoFailedItem({ task, ...retryProps }: RetryProps & { task: VideoFailed }) {
    return <FailedItemBase
        task={task}
        input={task.input.map(file => file.path.split("/").slice(-1)[0]).join(", ")}
        InsertDialog={VideoInsert}
        {...retryProps}
    />;
}


export function ImageFailedItem({ task, ...retryProps }: RetryProps & { task: ImageFailed }) {
    return <FailedItemBase
        task={task}
        input={task.input.map(file => file.path.split("/").slice(-1)[0]).join(", ")}
        InsertDialog={ImageInsert}
        {...retryProps}
    />;
}

export function LLMFailedItem({ task, ...retryProps }: RetryProps & { task: LLMFailed }) {
    return <FailedItemBase
        task={task}
        input={task.input}
        InsertDialog={LLMInsert}
        {...retryProps}
    />;
}
