import { Box, DialogContent, DialogTitle, Divider, Paper, Typography } from "@mui/material";
import type { ReactNode } from "react";
import Dialog from "~/components/action_dialog";
import { NobarOverflow } from "~/components/frame";
import { islandGap } from "~/theme";

export function EditorDialog({
    title,
    onClose,
    children,
}: {
    title: string;
    onClose?: () => void;
    children: ReactNode;
}) {
    return (
        <Dialog
            open
            fullScreen
            slotProps={{ paper: { sx: { bgcolor: "background.default", backgroundImage: "none" } } }}
            onClose={onClose}
        >
            <DialogTitle sx={{ fontWeight: "bold", fontSize: "h5.fontSize" }}>{title}</DialogTitle>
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
                        xs: "1fr",
                        md: layout === "video" ? "1.1fr 1.1fr 0.9fr" : "2fr 3fr",
                    },
                    gridTemplateRows: {
                        xs: layout === "video" ? "auto auto fit-content(70dvh)" : undefined,
                        md: layout === "photo" ? "auto minmax(0, 1fr)" : "minmax(0, 1fr)",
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
                    "& > .island:first-child": {
                        gridRow: { md: layout === "photo" ? "span 2" : "auto" },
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
    divider = false,
    children,
}: {
    title: string;
    divider?: boolean;
    children?: ReactNode;
}) {
    return (
        <Box sx={{ flexShrink: 0, containerType: "inline-size" }}>
            <Box
                sx={{
                    display: "flex",
                    alignItems: "center",
                    height: 40,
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
            {divider && <Divider sx={{ mt: 3 }} />}
        </Box>
    );
}
