import { AppBar, Box, useTheme, useMediaQuery, IconButton, Avatar, Typography } from "@mui/material";
import ContrastRoundedIcon from "@mui/icons-material/ContrastRounded";
import { useColorScheme } from "@mui/material/styles";

import { useEffect } from "react";

import { useHealthQuery } from "../hooks/health";
import { setOpenMsg } from "../components/error_popout";
import DisconnectBackdrop from "./disconnect_backdrop";
import useLocalStorage from "../hooks/storage";

export default function AppBarComponent() {
    const theme = useTheme();
    const { setMode } = useColorScheme();
    const preferIsDark = useMediaQuery("(prefers-color-scheme: dark)");
    const [themeMode, setThemeMode] = useLocalStorage<
        "light" | "dark" | "system"
    >("theme-mode", "system");

    const health = useHealthQuery();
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
        setMode(newMode);
        setThemeMode(newMode);
    };

    useEffect(() => {
        setMode(themeMode);
    }, [themeMode]);

    return (
        <>
            <DisconnectBackdrop open={health.isError} />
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
                    </Box>
                    <IconButton aria-label="Change theme" onClick={changeThemeMode}>
                        <ContrastRoundedIcon />
                    </IconButton>
                </Box>
            </AppBar>
        </>
    );
}
