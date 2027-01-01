import {
    Alert,
    Box,
    DialogContent,
    DialogTitle,
    IconButton,
    LinearProgress,
    Stack,
    Typography,
} from "@mui/material";
import Close from "@mui/icons-material/CloseRounded";
import { useQuery } from "@tanstack/react-query";
import { useLayoutEffect, useRef } from "react";
import { api } from "~/hooks/api";
import type { ApiRunning } from "~/models/running";
import type { LLMSettings } from "~/models/settings";
import Dialog from "./action_dialog";

type Dialogue = { messages: LLMSettings["prompt"]; output: string; buffered: boolean };

const textPanel = {
    flex: 1,
    overflow: "auto",
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
    fontFamily: "monospace",
    fontSize: "0.875rem",
    lineHeight: 1.6,
    bgcolor: "action.hover",
    borderRadius: 2,
    p: 2,
} as const;

export default function LiveDialogue({ task, onClose }: { task: ApiRunning; onClose: () => void }) {
    const { data, isError } = useQuery({
        queryKey: ["task/running/dialogue", task.uid],
        queryFn: ({ signal }) =>
            api
                .get("task/running/dialogue", { searchParams: { uid: task.uid }, signal })
                .json<Dialogue | null>(),
        refetchInterval: 833,
        retry: false,
        gcTime: 0,
    });
    const prompt = useRef<HTMLDivElement>(null);
    const output = useRef<HTMLDivElement>(null);
    const follow = useRef(true);
    useLayoutEffect(() => {
        if (prompt.current) prompt.current.scrollTop = 0;
        follow.current = true;
    }, [data?.messages]);
    useLayoutEffect(() => {
        if (output.current && follow.current) output.current.scrollTop = output.current.scrollHeight;
    }, [data]);

    return (
        <Dialog open onClose={onClose} fullWidth maxWidth="lg" aria-labelledby="dialogue-title">
            <DialogTitle id="dialogue-title" sx={{ display: "flex", alignItems: "center", gap: 2 }}>
                Live dialogue
                <IconButton aria-label="Close" onClick={onClose} sx={{ ml: "auto" }}>
                    <Close />
                </IconButton>
            </DialogTitle>
            <DialogContent>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 2, overflowWrap: "anywhere" }}>
                    <span className="numeric">#{task.uid}</span> · {task.worker_name} ·{" "}
                    {task.inputs[0].split("/").pop()}
                    {data?.buffered && " · Latest complete reply (provider does not stream)"}
                </Typography>
                {isError ? (
                    <Alert severity="error">Could not refresh the live dialogue.</Alert>
                ) : data === undefined ? (
                    <LinearProgress aria-label="Loading dialogue" />
                ) : data === null ? (
                    <Typography role="status">Waiting for the worker to report a prompt…</Typography>
                ) : (
                    <Box
                        sx={{
                            display: "grid",
                            gridTemplateColumns: { xs: "1fr", md: "1fr 1fr" },
                            gridAutoRows: "minmax(0, 1fr)",
                            height: "min(62dvh, 640px)",
                            gap: 2,
                        }}
                    >
                        <Stack sx={{ minWidth: 0, minHeight: 0, gap: 1 }}>
                            <Typography variant="subtitle2">Input prompt</Typography>
                            <Box ref={prompt} sx={textPanel}>
                                {data.messages.map((message, index) => (
                                    <Box key={index} sx={{ "& + &": { mt: 2 } }}>
                                        <Typography component="div" variant="overline" color="primary">
                                            {message.role}
                                        </Typography>
                                        {message.content}
                                    </Box>
                                ))}
                            </Box>
                        </Stack>
                        <Stack sx={{ minWidth: 0, minHeight: 0, gap: 1 }}>
                            <Typography variant="subtitle2">Model output</Typography>
                            <Box
                                ref={output}
                                sx={textPanel}
                                onScroll={({ currentTarget: panel }) => {
                                    follow.current =
                                        panel.scrollHeight - panel.clientHeight - panel.scrollTop < 24;
                                }}
                            >
                                {data.output || (
                                    <Typography variant="body2" color="text.secondary">
                                        Waiting for output…
                                    </Typography>
                                )}
                            </Box>
                        </Stack>
                    </Box>
                )}
            </DialogContent>
        </Dialog>
    );
}
