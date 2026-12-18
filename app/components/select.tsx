import { Select, MenuItem } from "@mui/material";
import { Language, Rotate, type LanguageKey } from "~/models/const";


export function RotateSelector({ value, onChange, small }: {
    value?: number | null | "";
    onChange: (value: number | null) => void;
    small?: boolean;
}) {
    return (
        <Select
            value={value === null ? "null" : value}
            onChange={(e) => {
                onChange(e.target.value === "null" ? null : Number(e.target.value));
            }}
            sx={{ width: 188 }}
            displayEmpty
            size={small ? "small" : "medium"}
        >
            {value === "" && <MenuItem value="" disabled>Mixed</MenuItem>}
            <MenuItem value="null">None</MenuItem>
            {Rotate.map((option, index) => (
                <MenuItem key={option} value={index}>
                    {option}
                </MenuItem>
            ))}
        </Select>
    );
}


export function OrgLangSelector({ value, onChange, clearOnly = false }: {
    value: LanguageKey | null | undefined;
    onChange: (value: LanguageKey | null) => void;
    clearOnly?: boolean;
}) {
    return (
        <Select
            value={value ?? "null"}
            disabled={clearOnly && !value}
            onChange={(e) => {
                onChange(e.target.value === "null" ? null : e.target.value);
            }}
            displayEmpty
            sx={{ width: 138, ml: 1 }}
        >
            <MenuItem value={"null"}>None</MenuItem>
            {Object.entries(Language)
                .filter(([key]) => key !== "zh-CN" && key !== "zh-TW")
                .map(([key, value]) => (
                    <MenuItem key={key} value={key} disabled={clearOnly}>
                        {value}
                    </MenuItem>
                ))
            }
        </Select>
    );
}


export function isValidDestination(originals: LanguageKey[], destination: string) {
    return destination !== "zh" && originals.every(original =>
        original !== destination &&
        !(original === "zh" && (destination === "zh-CN" || destination === "zh-TW"))
    );
}

export function DestLangSelector({ org, value, onChange, clearOnly = false }: {
    org: LanguageKey | LanguageKey[] | null | undefined;
    value: LanguageKey | null | undefined;
    onChange: (value: LanguageKey | null) => void;
    clearOnly?: boolean;
}) {
    const originals = Array.isArray(org) ? org : org ? [org] : [];
    return (
        <Select
            value={value ?? "null"}
            onChange={(e) => {
                onChange(e.target.value === "null" ? null : e.target.value);
            }}
            displayEmpty
            sx={{ width: 138, ml: 1 }}
            disabled={org == null || (clearOnly && !value)}
        >
            <MenuItem value={"null"}>None</MenuItem>
            {value && !isValidDestination(originals, value) &&
                <MenuItem value={value} disabled>{Language[value]}</MenuItem>
            }
            {Object.entries(Language)
                .filter(([key]) => isValidDestination(originals, key))
                .map(([key, value]) => (
                    <MenuItem key={key} value={key} disabled={clearOnly}>
                        {value}
                    </MenuItem>
                ))
            }
        </Select>
    );
}
