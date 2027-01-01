import Dialog from "~/components/action_dialog";
import { createRef, useState } from "react";
import { stageLabel } from "~/components/task_list";
import EditorActions, { RetryPanel, type EditorStatus } from "~/insert/editor_actions";
import { EditorDialog } from "~/insert/editor_layout";
import TaskEditor from "~/insert/task_editor";
import type { ApiFailed } from "~/models/failed";
import {
    Box,
    DialogContent,
    DialogTitle,
    Tab,
    Tabs,
    TableContainer,
    Table,
    TableHead,
    TableBody,
    TableRow,
    TableCell,
} from "@mui/material";

export function RetryDialog({
    parts,
    onCancel,
    onSubmitted,
}: {
    parts: ApiFailed[];
    onCancel: () => void;
    onSubmitted: (uid: number) => void;
}) {
    const [selected, setSelected] = useState(parts[0].uid);
    const [status, setStatus] = useState<Record<number, EditorStatus>>({});
    // Keep each draft mounted when switching tabs or another stage succeeds.
    const [panels] = useState(() => {
        if (parts.length === 1) return null;
        return Object.fromEntries(
            parts.map(
                ({ uid }) =>
                    [
                        uid,
                        {
                            commit: createRef<() => void>(),
                            setStatus: (next: EditorStatus) =>
                                setStatus((current) => ({ ...current, [uid]: next })),
                        },
                    ] as const,
            ),
        );
    });
    const editor = (part: ApiFailed) => (
        <TaskEditor task={part} onCancel={onCancel} onClose={() => onSubmitted(part.uid)} />
    );
    if (!panels) return editor(parts[0]);

    const multiple = parts.length > 1;
    const active = parts.find(({ uid }) => uid === selected) ?? parts[0];
    const busy = parts.some(({ uid }) => status[uid]?.busy);
    const blocked = parts.find(({ uid }) => !status[uid]?.canSubmit);
    const cancel = busy ? undefined : onCancel;
    return (
        <EditorDialog title="Retry" onClose={cancel}>
            {multiple && (
                <Tabs
                    value={active.uid}
                    onChange={(_, uid) => setSelected(uid)}
                    aria-label="Failed stages"
                    sx={{ px: 3, mb: 2 }}
                >
                    {parts.map((part) => (
                        <Tab
                            key={part.uid}
                            value={part.uid}
                            label={stageLabel(part)}
                            aria-controls={`retry-panel-${part.uid}`}
                        />
                    ))}
                </Tabs>
            )}
            {parts.map((part) => (
                <Box
                    key={part.uid}
                    id={`retry-panel-${part.uid}`}
                    role={multiple ? "tabpanel" : undefined}
                    aria-label={stageLabel(part)}
                    sx={{
                        display: part === active ? "flex" : "none",
                        flexDirection: "column",
                        flex: 1,
                        minHeight: 0,
                    }}
                >
                    <RetryPanel value={panels[part.uid]}>{editor(part)}</RetryPanel>
                </Box>
            ))}
            <EditorActions
                action="Retry"
                busy={busy}
                canSubmit={!blocked}
                lock={
                    blocked
                        ? `${stageLabel(blocked)}: ${status[blocked.uid]?.lock ?? "Check the stage settings."}`
                        : null
                }
                onCancel={cancel}
                onCommit={() => parts.forEach(({ uid }) => panels[uid].commit.current?.())}
            />
        </EditorDialog>
    );
}

export function ErrorDetailsDialog({
    onClose,
    errors,
}: {
    onClose: () => void;
    errors: { stage: string; attempt: number; message: string }[];
}) {
    return (
        <Dialog open onClose={onClose} maxWidth={false} fullWidth>
            <DialogTitle>Error details</DialogTitle>
            <DialogContent>
                <TableContainer>
                    <Table stickyHeader>
                        <TableHead>
                            <TableRow>
                                <TableCell>Stage</TableCell>
                                <TableCell>Attempt</TableCell>
                                <TableCell sx={{ width: "100%" }}>Error message</TableCell>
                            </TableRow>
                        </TableHead>
                        <TableBody>
                            {errors.map(({ stage, attempt, message }) => (
                                <TableRow key={`${stage}-${attempt}`}>
                                    <TableCell>{stage}</TableCell>
                                    <TableCell className="numeric">{attempt}</TableCell>
                                    <TableCell
                                        sx={{
                                            width: "100%",
                                            whiteSpace: "pre-wrap",
                                            overflowWrap: "anywhere",
                                        }}
                                    >
                                        {message}
                                    </TableCell>
                                </TableRow>
                            ))}
                        </TableBody>
                    </Table>
                </TableContainer>
            </DialogContent>
        </Dialog>
    );
}
