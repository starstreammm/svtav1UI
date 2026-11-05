import { Dialog, type DialogProps } from "@mui/material";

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
                        'button, [role="button"], [role="combobox"], [role="listbox"], [role="menu"]',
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
