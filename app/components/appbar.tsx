import {
    AppBar,
    Avatar,
    Box,
    Button,
    Chip,
    DialogActions,
    DialogContent,
    DialogTitle,
    IconButton,
    Tooltip,
    Typography,
    useMediaQuery,
    useTheme,
} from "@mui/material";
import CancelRoundedIcon from "@mui/icons-material/CancelRounded";
import ContrastRoundedIcon from "@mui/icons-material/ContrastRounded";
import PowerSettingsNewRoundedIcon from "@mui/icons-material/PowerSettingsNewRounded";
import { useColorScheme } from "@mui/material/styles";

import { useEffect, useState } from "react";

import { useFleetAction } from "../hooks/fleet";
import { useHealthQuery } from "../hooks/health";
import { UI_VERSION } from "../models/const";
import { setOpenMsg } from "../components/error_popout";
import ActionDialog from "./action_dialog";
import DisconnectBackdrop from "./disconnect_backdrop";
import useLocalStorage from "../hooks/storage";

const releaseTag = `v${UI_VERSION}`;

export default function AppBarComponent() {
    const theme = useTheme();
    const { setMode } = useColorScheme();
    const preferIsDark = useMediaQuery("(prefers-color-scheme: dark)");
    const [themeMode, setThemeMode] = useLocalStorage<
        "light" | "dark" | "system"
    >("theme-mode", "system");

    const health = useHealthQuery();
    const action = useFleetAction();
    const [confirm, setConfirm] = useState(false);
    const closing = health.data?.closing;
    const manualStop = health.data?.manual_stop.join(", ");
    const closeStatus = manualStop ? `Stop manually when idle: ${manualStop}` : "Closing safely…";
    const label = closing ? "Cancel safe close" : "Safe close";
    useEffect(() => {
        setOpenMsg(health.isSuccess);
    }, [health.isSuccess]);

    const changeThemeMode = () => {
        let newMode: "light" | "dark" | "system" = themeMode;
        if (themeMode === "system") {
            newMode = preferIsDark ? "light" : "dark";
        } else if (themeMode === "light") {
            newMode = preferIsDark ? "system" : "dark";
        } else if (themeMode === "dark") {
            newMode = preferIsDark ? "light" : "system";
        }
        setThemeMode(newMode);
    };

    useEffect(() => {
        setMode(themeMode);
    }, [themeMode, setMode]);

    return (
        <>
            <DisconnectBackdrop open={health.isError} closing={closing} />
            <AppBar
                position="static" className="island" color="inherit"
                sx={{
                    height: 64,
                    transition: theme.transitions.create([
                        "background-color",
                        "box-shadow",
                        "border-color",
                        "color",
                    ]),
                }}
            >
                <Box
                    sx={{
                        px: { xs: 1, md: 3 },
                        width: "100%",
                        height: "100%",
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                    }}
                >
                    <Box
                        sx={{
                            display: "flex",
                            gap: 1.5, alignItems: "center",
                            flexShrink: 0,
                        }}
                    >
                        <Avatar
                            alt="svtav1UI"
                            src="/icon.png"
                            variant="rounded"
                        />
                        <Typography variant="h6" sx={{ fontWeight: 700, display: { xs: "none", sm: "block" } }}>
                            SVT-AV1 UI
                        </Typography>
                        <Chip
                            component="a"
                            href="https://github.com/starstreammm/svtav1UI/releases"
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`${releaseTag} — View all GitHub releases (opens in a new tab)`}
                            label={releaseTag}
                            size="small"
                            variant="outlined"
                            clickable
                        />
                    </Box>
                    <Box sx={{ display: "flex", alignItems: "center", gap: 1, minWidth: 0 }}>
                        {closing && (
                            <Tooltip title={manualStop ? closeStatus : ""}>
                                <Typography role="status" variant="body2" color="warning.main" noWrap>
                                    {closeStatus}
                                </Typography>
                            </Tooltip>
                        )}
                        <Tooltip title={label}>
                            <IconButton
                                aria-label={label}
                                color={closing ? "warning" : "default"}
                                disabled={!health.isSuccess || action.isPending}
                                onClick={() =>
                                    closing
                                        ? action.mutate({ path: "shutdown", method: "delete" })
                                        : setConfirm(true)
                                }
                            >
                                {closing ? <CancelRoundedIcon /> : <PowerSettingsNewRoundedIcon />}
                            </IconButton>
                        </Tooltip>
                        <IconButton aria-label="Change theme" onClick={changeThemeMode}>
                            <ContrastRoundedIcon />
                        </IconButton>
                    </Box>
                </Box>
            </AppBar>
            {confirm && !closing && (
                <ActionDialog open onClose={() => setConfirm(false)} maxWidth="xs" fullWidth>
                    <DialogTitle>Safely close workers and manager?</DialogTitle>
                    <DialogContent>
                        <Box
                            component="ol"
                            sx={{ listStyle: "decimal", mb: 2, pl: 2.5, "& li + li": { mt: 1 } }}
                        >
                            <li>
                                Pause new work and resume suspended tasks so they can finish. Waiting tasks
                                stay in the queue.
                            </li>
                            <li>
                                After three seconds, take each worker offline once its tasks and translations
                                finish and the manager saves the results.
                            </li>
                            <li>
                                Once all workers are offline, shut down the manager and stop its Docker
                                container, if applicable.
                            </li>
                        </Box>
                        {manualStop && (
                            <Typography color="warning.main" sx={{ mb: 2 }}>
                                These workers need to be stopped manually once idle: {manualStop}.
                            </Typography>
                        )}
                        <Typography variant="body2" color="text.secondary">
                            Cancel from the header before the manager exits to restore previous pause
                            settings. Workers that have received a stop command need a manual restart.
                        </Typography>
                    </DialogContent>
                    <DialogActions>
                        <Button autoFocus onClick={() => setConfirm(false)}>
                            Cancel
                        </Button>
                        <Button
                            variant="contained"
                            color="warning"
                            data-dialog-confirm
                            onClick={() => {
                                setConfirm(false);
                                action.mutate({ path: "shutdown", method: "put" });
                            }}
                        >
                            Safe close
                        </Button>
                    </DialogActions>
                </ActionDialog>
            )}
        </>
    );
}
