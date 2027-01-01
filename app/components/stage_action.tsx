import Edit from "@mui/icons-material/EditRounded";
import Replay from "@mui/icons-material/ReplayRounded";
import { IconButton, MenuItem, Tooltip } from "@mui/material";
import type { ApiFailed } from "~/models/failed";
import type { ApiWaiting } from "~/models/waiting";
import IconMenu from "./icon_menu";
import { stageLabel } from "./task_list";

export default function StageAction<T extends ApiWaiting | ApiFailed>({
    action,
    parts,
    lock,
    onSelect,
    onRetryAll,
}: {
    action: "Edit" | "Retry";
    parts: T[];
    lock?: (part: T) => string | null;
    onSelect: (part: T) => void;
    onRetryAll?: (eligible: T[]) => void;
}) {
    const icon = action === "Edit" ? <Edit /> : <Replay />;
    if (parts.length > 1) {
        const eligible = parts.filter((part) => !lock?.(part));
        return (
            <IconMenu
                label={onRetryAll ? "Retry" : action + " stage"}
                icon={icon}
                disabled={!eligible.length}
                onDefault={onRetryAll ? () => onRetryAll(eligible) : undefined}
            >
                {parts.map((part) => (
                    <MenuItem
                        key={part.uid}
                        disabled={!eligible.includes(part)}
                        onClick={() => onSelect(part)}
                    >
                        {action} {stageLabel(part)}
                    </MenuItem>
                ))}
            </IconMenu>
        );
    }
    const [part] = parts;
    const reason = lock?.(part);
    const label = action === "Retry" && part.linked ? `Retry ${stageLabel(part)}` : action + " task";
    return (
        <Tooltip title={reason ?? label}>
            <span>
                <IconButton aria-label={label} disabled={!!reason} onClick={() => onSelect(part)}>
                    {icon}
                </IconButton>
            </span>
        </Tooltip>
    );
}
