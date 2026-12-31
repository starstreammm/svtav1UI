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

export function PauseTimeDialog({
    device,
    llm = false,
    onClose,
}: {
    device: FleetDevice;
    llm?: boolean;
    onClose: () => void;
}) {
    const action = useFleetAction();
    const saved = llm && !device.virtual ? device.llm_paused_until : device.deadline;
    const skipped = llm && !device.virtual && device.llm_busy_skipped;
    const [value, setValue] = useState(() => (saved ? localTime(saved) : ""));
    const deadline = Date.parse(value) / 1000;
    const base = `devices/${device.id}/` + (llm ? "pause-llm" : "alarm");
    const save = (query = "") => action.mutate({ path: base + query }, { onSuccess: onClose });

    return (
        <ActionDialog open onClose={action.isPending ? undefined : onClose}>
            <DialogTitle>
                {llm ? "Pause LLM task until" : "Schedule a pause"} · {deviceName(device)}
            </DialogTitle>
            <DialogContent>
                <TextField
                    fullWidth
                    margin="normal"
                    type="datetime-local"
                    label="Local date and time"
                    slotProps={{ inputLabel: { shrink: true } }}
                    value={value}
                    onChange={(event) => setValue(event.target.value)}
                    helperText={
                        llm
                            ? "Pause new model loads until this time. Loaded models keep translating. " +
                              (skipped
                                  ? "Busy time is skipped until the next scheduled window."
                                  : "Daily busy hours still apply.")
                            : "Only tasks expected to finish by this time will start. If any are still running, the device waits for them to finish or be canceled before pausing."
                    }
                />
                {skipped && (
                    <Button disabled={action.isPending} onClick={() => save("?busy=restore")}>
                        Use saved busy time
                    </Button>
                )}
            </DialogContent>
            <DialogActions>
                {saved && (
                    <Button disabled={action.isPending} onClick={() => save()}>
                        {llm ? "Clear pause" : "Clear alarm"}
                    </Button>
                )}
                <Button disabled={action.isPending} onClick={onClose}>
                    Cancel
                </Button>
                <Button
                    data-dialog-confirm
                    variant="contained"
                    loading={action.isPending}
                    disabled={!(deadline > Date.now() / 1000)}
                    onClick={() => save(`?${llm ? "until" : "deadline"}=${deadline}`)}
                >
                    Set
                </Button>
            </DialogActions>
        </ActionDialog>
    );
}

export default function WorkerAvailability({ device }: { device: FleetDevice }) {
    const [open, setOpen] = useState(false);
    const blocked = device.virtual && device.offline;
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
                    onClick={() => setOpen(true)}
                >
                    <Alarm />
                </IconButton>
            </Tooltip>
            {open && <PauseTimeDialog device={device} onClose={() => setOpen(false)} />}
        </>
    );
}
