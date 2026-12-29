import Alarm from "@mui/icons-material/AlarmRounded";
import {
    Button,
    DialogActions,
    DialogContent,
    DialogTitle,
    IconButton,
    TextField,
    Tooltip,
} from "@mui/material";
import { useState } from "react";
import ActionDialog from "./action_dialog";
import { deviceName, type FleetDevice, useFleetAction } from "~/hooks/fleet";

function localTime(seconds: number) {
    const date = new Date(seconds * 1000);
    return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export default function WorkerAvailability({ device }: { device: FleetDevice }) {
    const action = useFleetAction();
    const [value, setValue] = useState<string | null>(null);
    const deadline = Date.parse(value ?? "") / 1000;
    const base = `devices/${device.id}`;
    const blocked = device.virtual && device.offline;
    const save = (when?: number) =>
        action.mutate(
            { path: base + "/alarm" + (when ? "?deadline=" + when : "") },
            { onSuccess: () => setValue(null) },
        );
    const label = device.deadline
        ? device.deadline <= Date.now() / 1000
            ? "Pausing after current work"
            : "Pause at " + new Date(device.deadline * 1000).toLocaleString()
        : "Schedule a pause";

    return (
        <>
            <Tooltip title={blocked ? "" : label}>
                <IconButton
                    aria-label={label}
                    disabled={blocked}
                    color={device.deadline ? "primary" : "default"}
                    onClick={() => setValue(device.deadline ? localTime(device.deadline) : "")}
                >
                    <Alarm />
                </IconButton>
            </Tooltip>
            {value !== null && (
                <ActionDialog open onClose={() => setValue(null)}>
                    <DialogTitle>Schedule a pause · {deviceName(device)}</DialogTitle>
                    <DialogContent>
                        <TextField
                            fullWidth
                            margin="normal"
                            type="datetime-local"
                            label="Local date and time"
                            slotProps={{ inputLabel: { shrink: true } }}
                            value={value}
                            onChange={(event) => setValue(event.target.value)}
                            helperText="Only tasks expected to finish by this time will start. If any are still running, the device waits for them to finish or be canceled before pausing."
                        />
                    </DialogContent>
                    <DialogActions>
                        {device.deadline && <Button onClick={() => save()}>Clear alarm</Button>}
                        <Button onClick={() => setValue(null)}>Cancel</Button>
                        <Button
                            data-dialog-confirm
                            variant="contained"
                            disabled={action.isPending || !(deadline > Date.now() / 1000)}
                            onClick={() => save(deadline)}
                        >
                            Set
                        </Button>
                    </DialogActions>
                </ActionDialog>
            )}
        </>
    );
}
