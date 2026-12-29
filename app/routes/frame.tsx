import {
    Box,
    Button,
    Drawer,
    ListItemButton,
    ListItemIcon,
    ListItemText,
    Paper,
    Typography,
    Tooltip,
} from "@mui/material";
import Dashboard from "@mui/icons-material/DashboardRounded";
import Devices from "@mui/icons-material/DevicesRounded";
import Schedule from "@mui/icons-material/ScheduleRounded";
import Translate from "@mui/icons-material/TranslateRounded";
import Done from "@mui/icons-material/CheckCircleOutlineRounded";
import Failed from "@mui/icons-material/ErrorOutlineRounded";
import Tune from "@mui/icons-material/TuneRounded";
import Movie from "@mui/icons-material/MovieOutlined";
import Photo from "@mui/icons-material/PhotoOutlined";
import Subtitles from "@mui/icons-material/SubtitlesOutlined";
import Menu from "@mui/icons-material/MenuRounded";
import { useNavigate, Outlet, useLocation } from "react-router";
import { useState } from "react";
import AppBarComponent from "~/components/appbar";
import { autoHideScrollbar } from "~/components/frame";
import VideoInsert from "~/insert/video";
import ImageInsert from "~/insert/image";
import LLMInsert from "~/insert/llm";
import { useFunctionHealth } from "~/hooks/health";
import { islandGap } from "~/theme";

const groups = [
    ["", [["Dashboard", "/dashboard", Dashboard]]],
    [
        "Tasks",
        [
            ["Waiting", "/waiting", Schedule],
            ["Translations", "/llm-waiting", Translate],
            ["Completed", "/completed", Done],
            ["Failed", "/failed", Failed],
        ],
    ],
    [
        "Settings",
        [
            ["Device", "/devices", Devices],
            ["System", "/sys_settings", Tune],
            ["Transcoder", "/tran_settings", Movie],
            ["Whisper", "/whisper_settings", Subtitles],
            ["Translation", "/llm_settings", Translate],
        ],
    ],
] as const;

export default function Home() {
    const { pathname } = useLocation();
    const activePath = pathname === "/" ? "/dashboard" : pathname;
    const navigate = useNavigate();
    const [mobile, setMobile] = useState(false);
    const [insert, setInsert] = useState("");
    const close = () => setInsert("");
    const health = useFunctionHealth(true);
    const options = [
        [
            "Video",
            Movie,
            health.video && health.whisper
                ? (health.ffmpeg ?? "Activate an SVT-AV1 or Whisper worker.")
                : null,
        ],
        ["Photo", Photo, health.image],
        ["Translate", Translate, health.translator],
    ] as const;
    const nav = (
        <Box
            component="nav"
            sx={{
                p: 1.5,
                width: 234,
                "& .MuiListItemButton-root": { borderRadius: 2.5, px: 1.5, py: 0.55 },
                "& .MuiListItemIcon-root": { minWidth: 36 },
            }}
        >
            {groups.map(([label, items]) => (
                <Box key={label}>
                    {label && <Typography className="nav-label">{label}</Typography>}
                    {items.map(([name, path, Icon]) => (
                        <ListItemButton
                            key={path}
                            selected={activePath === path}
                            onClick={() => {
                                setMobile(false);
                                navigate(path);
                            }}
                        >
                            <ListItemIcon>
                                <Icon fontSize="small" />
                            </ListItemIcon>
                            <ListItemText primary={name} />
                        </ListItemButton>
                    ))}
                </Box>
            ))}
            <Typography className="nav-label">Add task</Typography>
            {options.map(([name, Icon, lock]) => (
                <Tooltip key={name} title={lock ?? ""} placement="right">
                    <div>
                        <ListItemButton
                            disabled={!!lock}
                            onClick={() => {
                                setMobile(false);
                                setInsert(name);
                            }}
                        >
                            <ListItemIcon>
                                <Icon fontSize="small" />
                            </ListItemIcon>
                            <ListItemText primary={name} />
                        </ListItemButton>
                    </div>
                </Tooltip>
            ))}
        </Box>
    );
    const dialogs = { onClose: close, onCancel: close };
    return (
        <Box
            sx={{
                height: "100dvh",
                display: "flex",
                flexDirection: "column",
                p: islandGap,
                gap: islandGap,
                bgcolor: "background.default",
            }}
        >
            {insert === "Video" && (
                <VideoInsert {...dialogs} startWithSubtitlesOnly={health.video !== null} />
            )}
            {insert === "Photo" && <ImageInsert {...dialogs} />}
            {insert === "Translate" && <LLMInsert {...dialogs} />}
            <AppBarComponent />
            <Button
                sx={{ display: { md: "none" }, alignSelf: "start", color: "text.primary" }}
                startIcon={<Menu />}
                onClick={() => setMobile(true)}
            >
                Menu
            </Button>
            <Drawer open={mobile} onClose={() => setMobile(false)}>
                {nav}
            </Drawer>
            <Box sx={{ display: "flex", gap: islandGap, flex: 1, minHeight: 0 }}>
                <Paper
                    className="island"
                    sx={{ display: { xs: "none", md: "block" }, overflow: "auto", flexShrink: 0 }}
                >
                    {nav}
                </Paper>
                <Box
                    component="main"
                    className="auto-hide-scrollbar"
                    ref={autoHideScrollbar}
                    sx={{ flex: 1, minWidth: 0, overflow: "auto" }}
                >
                    <Outlet />
                </Box>
            </Box>
        </Box>
    );
}
