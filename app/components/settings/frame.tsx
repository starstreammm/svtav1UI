import { Box, Paper, Typography, Button, Switch, Tooltip } from "@mui/material";
import ReplayRoundedIcon from "@mui/icons-material/ReplayRounded";

export function SettingsStatus({ name, isError }: { name: string; isError: boolean }) {
    return <Typography>{isError ? `${name} settings unavailable.` : "Loading settings…"}</Typography>;
}

interface SettingLabel {
    title: string;
    desc?: string;
    layout?: "row" | "stacked" | "compact";
}

export function SettingItemFrame({
    title,
    desc = "",
    layout = "row",
    children,
}: SettingLabel & { children: React.ReactNode }) {
    const stacked = layout === "stacked";
    const compact = layout === "compact";
    return (
        <Box
            sx={{
                display: "flex",
                width: "100%",
                flexDirection: stacked ? "column" : "row",
                justifyContent: stacked ? "flex-start" : "space-between",
                alignItems: stacked ? "stretch" : "center",
                flexWrap: layout === "row" ? "wrap" : "nowrap",
                gap: compact ? 3 : stacked ? 1 : 1.5,
                pt: compact ? 0 : 3,
            }}
        >
            <Tooltip title={desc}>
                <Typography variant="body1">{title}</Typography>
            </Tooltip>
            {children}
        </Box>
    );
}

export function SettingSwitch({
    title,
    desc,
    layout,
    checked,
    disabled,
    onChange,
}: SettingLabel & {
    checked: boolean;
    disabled?: boolean;
    onChange: (checked: boolean) => void;
}) {
    return (
        <SettingItemFrame title={title} desc={desc} layout={layout}>
            <Switch
                checked={checked}
                disabled={disabled}
                onChange={(_, value) => onChange(value)}
                slotProps={{ input: { "aria-label": title } }}
            />
        </SettingItemFrame>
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
