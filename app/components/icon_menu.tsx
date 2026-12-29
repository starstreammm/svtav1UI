import { Box, Button, ClickAwayListener, IconButton, MenuList, Paper, Popper } from "@mui/material";
import ExpandMore from "@mui/icons-material/ExpandMoreRounded";
import { useId, useRef, useState, type ReactNode } from "react";

export default function IconMenu({
    label,
    icon,
    disabled,
    onDefault,
    moreLabel,
    multiple = false,
    children,
}: {
    label: string;
    icon: ReactNode;
    disabled: boolean;
    onDefault?: () => void;
    moreLabel?: string;
    multiple?: boolean;
    children: ReactNode;
}) {
    const id = useId();
    const anchor = useRef<HTMLButtonElement>(null);
    const [mode, setMode] = useState<"hover" | "focus" | null>(null);
    const close = () => setMode(null);
    const toggle = () => setMode(mode === "focus" ? null : "focus");
    const menuProps = {
        "aria-haspopup": "menu",
        "aria-expanded": !!mode,
        "aria-controls": mode ? id : undefined,
    } as const;
    const triggerProps = {
        ...menuProps,
        ref: anchor,
        onClick: () => {
            if (!onDefault) return toggle();
            if (moreLabel) close();
            onDefault();
        },
        onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>) => {
            if (event.key === "ArrowDown") {
                event.preventDefault();
                setMode("focus");
            }
        },
    };
    return (
        <ClickAwayListener onClickAway={close}>
            <Box
                onMouseEnter={() => {
                    if (disabled || mode) return;
                    if (
                        onDefault ||
                        (multiple && window.matchMedia("(hover: hover) and (pointer: fine)").matches)
                    ) {
                        setMode("hover");
                    }
                }}
                onMouseLeave={() => {
                    if (mode === "hover") close();
                }}
                onBlur={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget)) close();
                }}
                onKeyDown={(event) => {
                    if (event.key === "Escape") {
                        close();
                        anchor.current?.focus();
                    }
                }}
            >
                {moreLabel ? (
                    <>
                        <Button {...triggerProps} variant="contained" startIcon={icon} loading={disabled}>
                            {label}
                        </Button>
                        <IconButton
                            {...menuProps}
                            aria-label={moreLabel}
                            disabled={disabled}
                            onClick={toggle}
                            sx={{
                                display: "none",
                                "@media (any-pointer: coarse)": { display: "inline-flex" },
                            }}
                        >
                            <ExpandMore />
                        </IconButton>
                    </>
                ) : (
                    <IconButton
                        {...triggerProps}
                        disabled={disabled}
                        aria-label={label}
                        onContextMenu={(event) => {
                            if (!onDefault) return;
                            event.preventDefault();
                            setMode("focus");
                        }}
                    >
                        {icon}
                    </IconButton>
                )}
                <Popper
                    open={!!mode && !disabled}
                    anchorEl={anchor.current}
                    placement="bottom-end"
                    disablePortal
                    sx={{ zIndex: 2, py: 0.75 }}
                >
                    <Paper elevation={6} sx={{ borderRadius: 2 }}>
                        <MenuList
                            id={id}
                            aria-label={label}
                            autoFocusItem={mode === "focus"}
                            onClick={multiple ? undefined : close}
                        >
                            {children}
                        </MenuList>
                    </Paper>
                </Popper>
            </Box>
        </ClickAwayListener>
    );
}
