import { Button, DialogActions, DialogTitle, Typography } from "@mui/material";
import type { ReactNode } from "react";
import Dialog from "~/components/action_dialog";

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
    editing,
    retrying,
    busy,
    canSubmit,
    lock,
    onCancel,
    onCommit,
    children,
}: {
    editing: boolean;
    retrying?: boolean;
    busy: boolean;
    canSubmit: boolean;
    lock: string | null;
    onCancel?: () => void;
    onCommit: () => void;
    children?: ReactNode;
}) {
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
                {editing ? "Save" : retrying ? "Retry" : "Insert"}
            </Button>
        </DialogActions>
    );
}
