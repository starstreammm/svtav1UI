import { Box, Paper, Typography, Button, Tooltip } from "@mui/material";
import ReplayRoundedIcon from "@mui/icons-material/ReplayRounded";

export function SettingItemFrame({
    title,
    desc = "",
    stacked = false,
    children,
}: {
    title: string;
    desc?: string;
    stacked?: boolean;
    children: React.ReactNode;
}) {
    return (
        <Box
            sx={{
                display: "flex",
                width: "100%",
                flexDirection: stacked ? "column" : "row",
                justifyContent: stacked ? "flex-start" : "space-between",
                alignItems: stacked ? "stretch" : "center",
                flexWrap: stacked ? "nowrap" : "wrap",
                gap: stacked ? 1 : 1.5,
                pt: 3,
            }}
        >
            <Tooltip title={desc}>
                <Typography variant="body1">{title}</Typography>
            </Tooltip>
            {children}
        </Box>
    );
}

export function SettingTitleFrame({
    title,
    reset,
    children,
}: {
    title: string;
    reset?: () => void;
    children?: React.ReactNode;
}) {
    return (
        <Paper
            className="island"
            sx={{
                p: 3,
                display: "flex",
                justifyContent: "space-between",
                gap: 2,
                alignItems: "center",
                flexWrap: "wrap",
            }}
        >
            <Typography component="h1" variant="h5" sx={{ fontWeight: 700 }}>
                {title}
            </Typography>
            {children}
            {reset && (
                <Button variant="contained" onClick={reset} startIcon={<ReplayRoundedIcon />}>
                    Reset
                </Button>
            )}
        </Paper>
    );
}

export function SettingSection({ title, children }: { title?: string; children: React.ReactNode }) {
    return (
        <Paper className="island" sx={{ px: 3, pb: 3 }}>
            {title && (
                <Typography component="h2" variant="h6" sx={{ pt: 3, fontWeight: 650 }}>
                    {title}
                </Typography>
            )}
            {children}
        </Paper>
    );
}
