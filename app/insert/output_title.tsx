import { Box, ButtonBase, Paper, Typography } from "@mui/material";
import FolderRoundedIcon from "@mui/icons-material/FolderRounded";
import ChevronRightRoundedIcon from "@mui/icons-material/ChevronRightRounded";
import { useState } from "react";
import PathDialog, { type useOutputDirectory } from "~/components/path_dialog";
import { IslandHeader } from "./editor_layout";

export default function OutputIsland({
    directory,
    mergedOutput,
    children,
}: {
    directory: ReturnType<typeof useOutputDirectory> | null;
    mergedOutput?: React.ReactNode;
    children?: React.ReactNode;
}) {
    const [open, setOpen] = useState(false);
    const value = directory?.value ?? "Same as input folder";
    const path = value.replace(/\/+$/, "");
    const split = path.lastIndexOf("/") + 1;

    return (
        <Paper className="island">
            <IslandHeader title="Output">
                <Box
                    sx={{
                        display: "flex",
                        gap: 1,
                        whiteSpace: "nowrap",
                        "@container (width < 26rem)": {
                            "& .MuiButton-outlined": { minWidth: 36 },
                            "& .MuiButton-outlined .MuiButton-startIcon": { m: 0 },
                            "& .MuiButton-outlined .rename-label": { display: "none" },
                        },
                        "@container (width < 16rem)": {
                            "& .MuiButton-contained": { minWidth: 36 },
                            "& .MuiButton-contained .MuiButton-startIcon": { m: 0 },
                            "& .MuiButton-contained .rename-label": { display: "none" },
                        },
                    }}
                >
                    {directory && children}
                </Box>
            </IslandHeader>
            <ButtonBase
                disabled={!directory}
                aria-label={value ? `Output path: ${value}` : "Output path"}
                title={value}
                onClick={() => setOpen(true)}
                sx={{
                    flexShrink: 0,
                    justifyContent: "flex-start",
                    gap: 1.5,
                    mt: 1,
                    p: 1.5,
                    borderRadius: "12px",
                    bgcolor: "rgba(var(--mui-palette-primary-mainChannel) / 0.12)",
                    "&.Mui-disabled": { color: "text.secondary", bgcolor: "action.disabledBackground" },
                    "&:hover": {
                        bgcolor: "rgba(var(--mui-palette-primary-mainChannel) / 0.22)",
                    },
                    "&.Mui-focusVisible": {
                        outline: "2px solid",
                        outlineColor: "primary.main",
                    },
                }}
            >
                <FolderRoundedIcon color={directory ? "primary" : "inherit"} sx={{ fontSize: 30 }} />
                <Box
                    component="span"
                    sx={{
                        display: "flex",
                        minWidth: 0,
                        alignItems: "baseline",
                    }}
                >
                    {split > 0 && (
                        <Typography component="span" variant="body2" color="text.secondary" noWrap>
                            {path.slice(0, split)}
                        </Typography>
                    )}
                    <Typography
                        component="span"
                        variant="body2"
                        noWrap
                        sx={{
                            fontWeight: 650,
                            flexShrink: 0,
                            maxWidth: "100%",
                        }}
                    >
                        {path.slice(split) || value || "Output path"}
                    </Typography>
                </Box>
                {directory && <ChevronRightRoundedIcon sx={{ ml: "auto", color: "text.secondary" }} />}
            </ButtonBase>
            {mergedOutput && <div className="file-output merged-output">{mergedOutput}</div>}
            {open && directory && (
                <PathDialog
                    label="Output path"
                    purpose={directory.purpose}
                    value={directory.value}
                    onSelect={directory.onChange}
                    onClose={() => setOpen(false)}
                />
            )}
        </Paper>
    );
}
