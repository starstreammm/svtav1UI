import { Button, Dialog, DialogActions, DialogTitle, type ButtonProps, type DialogProps } from "@mui/material";
import { useState } from "react";

/** Enter activates the marked primary action; MUI routes Escape to onClose. */
export default function ActionDialog({ onKeyDown, ...props }: DialogProps) {
    return (
        <Dialog
            {...props}
            onKeyDown={(event) => {
                onKeyDown?.(event);
                if (
                    event.defaultPrevented ||
                    event.nativeEvent.isComposing ||
                    event.key !== "Enter" ||
                    event.shiftKey ||
                    event.ctrlKey ||
                    event.altKey ||
                    event.metaKey
                )
                    return;

                const target = event.target as HTMLElement;
                const dialog =
                    event.currentTarget.querySelector('[role="dialog"]');
                // Events from nested dialogs and portaled menus must stay in that surface.
                if (target.closest('[role="dialog"]') !== dialog) return;
                if (
                    target.closest(
                        'button, summary, [role="button"], [role="combobox"], [role="listbox"], [role="menu"]',
                    )
                )
                    return;

                event.preventDefault();
                event.stopPropagation();
                if (event.repeat) return;
                const confirm = dialog?.querySelector<HTMLButtonElement>(
                    "button[data-dialog-confirm]",
                );
                if (confirm && !confirm.disabled) confirm.click();
            }}
        />
    );
}

export function ConfirmButton({
    question,
    onConfirm,
    ...props
}: Omit<ButtonProps, "onClick"> & { question: string; onConfirm: () => void }) {
    const [open, setOpen] = useState(false);
    const close = () => setOpen(false);

    return (
        <>
            <Button {...props} onClick={() => setOpen(true)} />
            {open && (
                <ActionDialog open onClose={close}>
                    <DialogTitle>{question}</DialogTitle>
                    <DialogActions>
                        <Button variant="outlined" color="error" onClick={close}>
                            Cancel
                        </Button>
                        <Button
                            variant="contained"
                            color="primary"
                            data-dialog-confirm
                            onClick={() => {
                                close();
                                onConfirm();
                            }}
                        >
                            Confirm
                        </Button>
                    </DialogActions>
                </ActionDialog>
            )}
        </>
    );
}
