import {
    Box,
    DialogContent,
    DialogTitle,
    Paper,
    Typography,
} from "@mui/material";
import { useContext, type ReactNode } from "react";
import Dialog from "~/components/action_dialog";
import { NobarOverflow } from "~/components/frame";
import { islandGap } from "~/theme";
import { RetryPanel } from "./editor_actions";

export function EditorDialog({
    title,
    onClose,
    children,
}: {
    title: string;
    onClose?: () => void;
    children: ReactNode;
}) {
    if (useContext(RetryPanel)) return <>{children}</>;
    return (
        <Dialog
            open
            fullScreen
            slotProps={{
                paper: {
                    sx: {
                        bgcolor: "background.default",
                        backgroundImage: "none",
                    },
                },
            }}
            onClose={onClose}
        >
            <DialogTitle sx={{ fontWeight: "bold", fontSize: "h5.fontSize" }}>
                {title}
            </DialogTitle>
            {children}
        </Dialog>
    );
}

export function EditorContent({
    layout,
    children,
}: {
    layout: "video" | "photo" | "translation";
    children: ReactNode;
}) {
    return (
        <DialogContent sx={{ p: 0, px: islandGap, pb: 1 }}>
            <Box
                sx={{
                    display: "grid",
                    gridTemplateColumns: {
                        xs: "minmax(0, 1fr)",
                        md:
                            layout === "translation"
                                ? "1fr 1.618fr"
                                : "minmax(0, 1fr) min(33%, 533px)",
                    },
                    gridTemplateRows: {
                        md:
                            layout === "translation"
                                ? "minmax(0, 1fr)"
                                : "auto minmax(10rem, 1fr)",
                    },
                    height: { md: "100%" },
                    gap: islandGap,
                    "& > .island": {
                        display: "flex",
                        flexDirection: "column",
                        gap: 1,
                        minWidth: 0,
                        overflow: "auto",
                        p: { xs: 2, lg: 3 },
                    },
                    "& > .media-files": {
                        gridRow: { md: "1 / -1" },
                        maxHeight: { xs: "65dvh", md: "none" },
                    },
                }}
            >
                {children}
            </Box>
        </DialogContent>
    );
}

export function EditorSettings({ children }: { children: ReactNode }) {
    return (
        <Paper className="island">
            <IslandHeader title="Settings" />
            <NobarOverflow>{children}</NobarOverflow>
        </Paper>
    );
}

export function IslandHeader({
    title,
    children,
}: {
    title: ReactNode;
    children?: ReactNode;
}) {
    return (
        <Box sx={{ flexShrink: 0, containerType: "inline-size" }}>
            <Box
                sx={{
                    display: "flex",
                    alignItems: "center",
                    minHeight: 40,
                    flexWrap: "wrap",
                    gap: 1,
                    "@container (width < 23rem)": { gap: 0.5 },
                }}
            >
                <Typography
                    variant="h6"
                    sx={{
                        mr: "auto",
                        fontWeight: "bold",
                        fontSize: "clamp(1rem, 1.5vw, 1.25rem)",
                        lineHeight: "20px",
                        textWrap: "balance",
                    }}
                >
                    {title}
                </Typography>
                {children}
            </Box>
        </Box>
    );
}
