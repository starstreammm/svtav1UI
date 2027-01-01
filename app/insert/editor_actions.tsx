import { Button, DialogActions, DialogTitle, Typography } from "@mui/material";
import {
    createContext,
    useContext,
    useImperativeHandle,
    useLayoutEffect,
    type ReactNode,
    type Ref,
} from "react";
import Dialog from "~/components/action_dialog";

export interface EditorStatus {
    busy: boolean;
    canSubmit: boolean;
    lock: string | null;
}

// Each tab keeps its own editor state, but shares the group's submit button.
export const RetryPanel = createContext<{
    commit: Ref<() => void>;
    setStatus: (status: EditorStatus) => void;
} | null>(null);

export function TaskSettingsStatus({ isError, onCancel }: { isError: boolean; onCancel: () => void }) {
    return (
        <Dialog open onClose={onCancel}>
            <DialogTitle>{isError ? "Transcode settings unavailable." : "Loading settings…"}</DialogTitle>
            <DialogActions>
                <Button onClick={onCancel}>Cancel</Button>
            </DialogActions>
        </Dialog>
    );
}

export default function EditorActions({
    action,
    busy,
    canSubmit,
    lock,
    onCancel,
    onCommit,
    children,
}: EditorStatus & {
    action: "Save" | "Retry" | "Insert";
    onCancel?: () => void;
    onCommit: () => void;
    children?: ReactNode;
}) {
    const panel = useContext(RetryPanel);
    useImperativeHandle(panel?.commit, () => onCommit, [onCommit]);
    useLayoutEffect(() => {
        panel?.setStatus({ busy, canSubmit, lock });
    }, [panel, busy, canSubmit, lock]);
    if (panel) return null;

    return (
        <DialogActions sx={{ pb: 3, pr: 3, gap: 1 }}>
            {children}
            {lock && (
                <Typography role="status" color="text.secondary">
                    {lock}
                </Typography>
            )}
            <Button variant="outlined" color="error" disabled={!onCancel} onClick={onCancel}>
                Cancel
            </Button>
            <Button
                variant="contained"
                data-dialog-confirm
                onClick={onCommit}
                disabled={!canSubmit}
                loading={busy}
                loadingPosition="end"
            >
                {action}
            </Button>
        </DialogActions>
    );
}
