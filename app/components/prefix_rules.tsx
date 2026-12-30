import { Button, IconButton, MenuItem, Stack, TextField } from "@mui/material";
import Up from "@mui/icons-material/ArrowUpwardRounded";
import Down from "@mui/icons-material/ArrowDownwardRounded";
import Remove from "@mui/icons-material/RemoveCircleOutlineRounded";
import Add from "@mui/icons-material/AddRounded";
import { PathField } from "~/components/path_dialog";
import type { Device } from "~/hooks/fleet";
import type { PrefixRule, SystemSettings } from "~/models/settings";

type EditableRule = PrefixRule & { replace?: string };

export default function PrefixRules<T extends EditableRule>({
    device,
    mode,
    rules,
    empty,
    onMode,
    onRules,
}: {
    device?: Device;
    mode: SystemSettings["prefix_mode"];
    rules: T[];
    empty: T;
    onMode: (mode: SystemSettings["prefix_mode"]) => void;
    onRules: (rules: T[]) => void;
}) {
    const edit = (index: number, patch: Partial<EditableRule>) =>
        onRules(rules.map((r, i) => (i === index ? { ...r, ...patch } : r)));
    const move = (from: number, to: number) => {
        const next = [...rules];
        next.splice(to, 0, ...next.splice(from, 1));
        onRules(next);
    };
    return (
        <>
            <TextField
                select
                label="Rule order"
                value={mode}
                onChange={(e) => onMode(e.target.value as typeof mode)}
            >
                <MenuItem value="longest first">Longest first</MenuItem>
                <MenuItem value="manual">Manual · first match</MenuItem>
            </TextField>
            {rules.map((rule, i) => (
                <Stack
                    key={i}
                    direction={{ xs: "column", sm: "row" }}
                    sx={{ gap: 1, alignItems: { sm: "center" } }}
                >
                    <TextField
                        select
                        size="small"
                        label="Mode"
                        sx={{ minWidth: 118 }}
                        value={rule.mode}
                        onChange={(e) => edit(i, { mode: e.target.value as PrefixRule["mode"] })}
                    >
                        <MenuItem value="normal">Normal</MenuItem>
                        <MenuItem value="regular">Regular</MenuItem>
                    </TextField>
                    <PathField
                        purpose="prefix"
                        label={device ? "Manager path" : "Manager path to hide"}
                        value={rule.find}
                        onChange={(find) => edit(i, { find })}
                    />
                    {rule.replace !== undefined && (
                        <PathField
                            purpose="prefix"
                            device={device}
                            label="Worker path"
                            value={rule.replace}
                            onChange={(replace) => edit(i, { replace })}
                        />
                    )}
                    <Stack direction="row">
                        <IconButton aria-label="Move rule up" disabled={!i} onClick={() => move(i, i - 1)}>
                            <Up />
                        </IconButton>
                        <IconButton
                            aria-label="Move rule down"
                            disabled={i === rules.length - 1}
                            onClick={() => move(i, i + 1)}
                        >
                            <Down />
                        </IconButton>
                        <IconButton
                            aria-label="Remove rule"
                            color="error"
                            onClick={() => onRules(rules.filter((_, j) => i !== j))}
                        >
                            <Remove />
                        </IconButton>
                    </Stack>
                </Stack>
            ))}
            <Button
                variant="outlined"
                color="inherit"
                startIcon={<Add />}
                onClick={() => onRules([...rules, empty])}
            >
                Add rule
            </Button>
        </>
    );
}
