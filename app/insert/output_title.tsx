import { Box, ButtonBase, Typography } from "@mui/material";
import FolderRoundedIcon from "@mui/icons-material/FolderRounded";
import ChevronRightRoundedIcon from "@mui/icons-material/ChevronRightRounded";
import { useState } from "react";
import PathDialog, { type useOutputDirectory } from "~/components/path_dialog";
import { IslandHeader } from "./editor_layout";

export type OutputDirectory = ReturnType<typeof useOutputDirectory>;

export default function OutputTitle({
    directory,
    divider = false,
    children,
}: {
    directory: OutputDirectory;
    divider?: boolean;
    children?: React.ReactNode;
}) {
    const [open, setOpen] = useState(false);
    const path = directory.value.replace(/\/+$/, "");
    const split = path.lastIndexOf("/") + 1;

    return (
        <>
            <IslandHeader title="Output(s)" divider={divider}>
                <Box
                    sx={{
                        display: "flex",
                        gap: { xs: 2, lg: 3 },
                        whiteSpace: "nowrap",
                        "@container (23rem <= width < 27rem)": {
                            "& .MuiButton-startIcon": { display: "none" },
                        },
                        "@container (width < 23rem)": {
                            "& .MuiButton-root": { minWidth: 36 },
                            "& .MuiButton-startIcon": { m: 0 },
                            "& .rename-label": { display: "none" },
                        },
                    }}
                >
                    {children}
                </Box>
            </IslandHeader>
            <ButtonBase
                aria-label={directory.value ? `Output Path: ${directory.value}` : "Output Path"}
                title={directory.value}
                onClick={() => setOpen(true)}
                sx={{
                    flexShrink: 0,
                    justifyContent: "flex-start",
                    gap: 1.5,
                    mt: 1,
                    p: 1.5,
                    borderRadius: "12px",
                    bgcolor: "rgba(var(--mui-palette-primary-mainChannel) / 0.12)",
                    "&:hover": {
                        bgcolor: "rgba(var(--mui-palette-primary-mainChannel) / 0.22)",
                    },
                    "&.Mui-focusVisible": {
                        outline: "2px solid",
                        outlineColor: "primary.main",
                    },
                }}
            >
                <FolderRoundedIcon color="primary" sx={{ fontSize: 30 }} />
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
                        {path.slice(split) || directory.value || "Output Path"}
                    </Typography>
                </Box>
                <ChevronRightRoundedIcon sx={{ ml: "auto", color: "text.secondary" }} />
            </ButtonBase>
            {open && (
                <PathDialog
                    label="Output Path"
                    purpose={directory.purpose}
                    value={directory.value}
                    onSelect={directory.onChange}
                    onClose={() => setOpen(false)}
                />
            )}
        </>
    );
}
