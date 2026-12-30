import { Box, Grid, Paper, Typography } from "@mui/material";
import Input from "@mui/icons-material/SouthEastRounded";
import Output from "@mui/icons-material/ArrowOutwardRounded";
import Tune from "@mui/icons-material/TuneRounded";

export function autoHideScrollbar(element: HTMLElement | null) {
    if (!element) return;
    let timeout: number;
    const showScrollbar = () => {
        element.dataset.scrolling = "true";
        window.clearTimeout(timeout);
        timeout = window.setTimeout(() => delete element.dataset.scrolling, 833);
    };
    element.addEventListener("scroll", showScrollbar);
    return () => {
        element.removeEventListener("scroll", showScrollbar);
        window.clearTimeout(timeout);
        delete element.dataset.scrolling;
    };
}

export function NobarOverflow({ children, gap = 0 }: { children: React.ReactNode; gap?: number }) {
    return (
        <Box
            sx={{
                gap: gap,
                display: "flex",
                flexDirection: "column",
                width: "100%",
                height: "100%",
                overflowY: "scroll",
                overflowX: "hidden",
                scrollbarWidth: "none", // Firefox
                "&::-webkit-scrollbar": {
                    // Chrome / Safari
                    display: "none",
                },
            }}
        >
            {children}
        </Box>
    );
}

export function ColumnWidth({
    children,
    width,
    gap = 0,
}: {
    children: React.ReactNode,
    width?: string,
    gap?: number,
}) {
    return (
        <Box sx={{
            display: "flex",
            flexDirection: "column",
            width: width,
            height: "100%",
            px: 1,
            gap: gap,
            flexShrink: 0,
            flex: width ? undefined : 1,
            minWidth: 0,
        }}>
            {children}
        </Box>
    );
}

export function TaskGrid({
    input,
    output,
    encoding,
}: {
    input: React.ReactNode;
    output: React.ReactNode;
    encoding?: React.ReactNode;
}) {
    return (
        <Grid container spacing={{ xs: 1.5, sm: 2 }} sx={{ alignItems: "start" }}>
            <GridColumn title="Input">{input}</GridColumn>
            <GridColumn title="Output">{output}</GridColumn>
            {encoding && <GridColumn title="Encoding">{encoding}</GridColumn>}
        </Grid>
    );
}

function GridColumn({
    title,
    children,
}: {
    title: "Input" | "Output" | "Encoding";
    children: React.ReactNode;
}) {
    const Icon = { Input, Output, Encoding: Tune }[title];
    return (
        <Grid size={{ xs: 12, md: title === "Encoding" ? 12 : 6 }}>
            <Paper component="section" className="island task-island">
                <Typography
                    component="h3"
                    variant="subtitle1"
                    sx={{ display: "flex", alignItems: "center", gap: 1, fontWeight: 700 }}
                >
                    <Icon fontSize="small" sx={{ color: "text.secondary" }} />
                    {title}
                </Typography>
                {children}
            </Paper>
        </Grid>
    );
}
