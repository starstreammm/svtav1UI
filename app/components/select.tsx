import { Select, MenuItem } from "@mui/material";
import { Language, Rotate, type LanguageKey } from "~/models/const";

export function RotateSelector({
    value,
    onChange,
    small,
    disabled,
}: {
    value?: number | null | "";
    onChange: (value: number | null) => void;
    small?: boolean;
    disabled?: boolean;
}) {
    return (
        <Select
            disabled={disabled}
            value={value === null ? "null" : value}
            onChange={(e) => {
                onChange(e.target.value === "null" ? null : Number(e.target.value));
            }}
            sx={{ width: 188 }}
            displayEmpty
            size={small ? "small" : "medium"}
        >
            {value === "" && (
                <MenuItem value="" disabled>
                    Mixed
                </MenuItem>
            )}
            <MenuItem value="null">None</MenuItem>
            {Rotate.map((option, index) => (
                <MenuItem key={option} value={index}>
                    {option}
                </MenuItem>
            ))}
        </Select>
    );
}

const wideLanguageStyle = {
    width: "14rem",
    minWidth: 0,
    "&& .MuiSelect-select": { whiteSpace: "normal", overflowWrap: "anywhere" },
};

type LanguageSelectorProps = {
    value: LanguageKey | null | undefined;
    onChange: (value: LanguageKey | null) => void;
    clearOnly?: boolean;
    wide?: boolean;
} & ({ kind: "source" } | { kind: "destination"; org: LanguageKey | LanguageKey[] | null | undefined });

export function LanguageSelector(props: LanguageSelectorProps) {
    const { value, onChange, clearOnly = false } = props;
    const destination = props.kind === "destination";
    const org = destination ? props.org : null;
    const originals = Array.isArray(org) ? org : org ? [org] : [];
    const accepts = (key: string) =>
        destination ? isValidDestination(originals, key) : key !== "zh-CN" && key !== "zh-TW";
    return (
        <Select
            value={value ?? "null"}
            disabled={(destination && org == null) || (clearOnly && !value)}
            onChange={(event) => onChange(event.target.value === "null" ? null : event.target.value)}
            displayEmpty
            sx={props.wide ? wideLanguageStyle : { width: 138, ml: 1 }}
        >
            <MenuItem value="null">None</MenuItem>
            {destination && value && !accepts(value) && (
                <MenuItem value={value} disabled>
                    {Language[value]}
                </MenuItem>
            )}
            {Object.entries(Language)
                .filter(([key]) => accepts(key))
                .map(([key, label]) => (
                    <MenuItem key={key} value={key} disabled={clearOnly}>
                        {label}
                    </MenuItem>
                ))}
        </Select>
    );
}

export function isValidDestination(originals: LanguageKey[], destination: string) {
    return (
        destination !== "zh" &&
        originals.every(
            (original) =>
                original !== destination &&
                !(original === "zh" && (destination === "zh-CN" || destination === "zh-TW")),
        )
    );
}
