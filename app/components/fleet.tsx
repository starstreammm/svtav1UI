import { IconButton, LinearProgress, MenuItem, Stack, Tooltip, Typography } from "@mui/material";
import Pause from "@mui/icons-material/PauseRounded";
import Play from "@mui/icons-material/PlayArrowRounded";
import IconMenu from "~/components/icon_menu";
import { type Device, type FleetDevice, gib, useFleetAction } from "~/hooks/fleet";

export function PauseButton({ device }: { device: FleetDevice }) {
    const action = useFleetAction();
    const change = (mode: "instant" | "drain") => {
        action.mutate({
            path: `devices/${device.id}/pause?paused=${!device.paused}&mode=${mode}`,
        });
    };
    if (device.paused) {
        const setup = !device.virtual && device.setup_pending;
        const label = setup ? "Save initial settings to resume" : "Resume";
        return (
            <Tooltip title={label}>
                <span>
                    <IconButton
                        aria-label={label}
                        disabled={setup || action.isPending}
                        onClick={() => change("drain")}
                    >
                        <Play />
                    </IconButton>
                </span>
            </Tooltip>
        );
    }
    const drainOnly = device.virtual || device.local_llm;
    return (
        <IconMenu
            label="Pause"
            icon={<Pause />}
            disabled={action.isPending}
            onDefault={() => {
                if (!drainOnly) change("instant");
            }}
        >
            <MenuItem disabled={drainOnly} onClick={() => change("instant")}>
                Pause now
            </MenuItem>
            <MenuItem onClick={() => change("drain")}>Pause after current work</MenuItem>
        </IconMenu>
    );
}

export function Load({ device }: { device: Device }) {
    return (
        <Stack spacing={1.25}>
            {[
                ["CPU", device.cpu, `${Math.round(device.cpu)}%`],
                [
                    "Memory",
                    (100 * device.memory) / device.inventory.memory,
                    `${gib(device.memory)} / ${gib(device.inventory.memory)}`,
                ],
            ].map(([label, value, display]) => (
                <div key={label}>
                    <Stack direction="row" sx={{ justifyContent: "space-between", mb: 0.6 }}>
                        <Typography variant="body2" color="text.secondary">
                            {label}
                        </Typography>
                        <Typography variant="body2">{display}</Typography>
                    </Stack>
                    <LinearProgress
                        aria-label={String(label)}
                        variant="determinate"
                        value={Math.min(100, Number(value))}
                        color={label === "CPU" ? "primary" : "secondary"}
                    />
                </div>
            ))}
        </Stack>
    );
}
