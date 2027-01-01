import { Box, Slider, TextField } from "@mui/material";
import { SettingItemFrame } from "./frame";

export function SettingSlider({
    title,
    desc,
    stacked,
    value,
    onChange,
    min,
    max,
    step = 1,
}: {
    title: string;
    desc?: string;
    stacked?: boolean;
    value: number;
    onChange: (value: number) => void;
    min: number;
    max: number;
    step?: number;
}) {
    return (
        <SettingItemFrame title={title} desc={desc} layout={stacked ? "stacked" : "row"}>
            <Box sx={{ display: "flex", alignItems: "center", gap: 3, maxWidth: "100%", minWidth: 0 }}>
                <Slider
                    aria-label={title}
                    value={value}
                    onChange={(_, newValue) => onChange(newValue as number)}
                    min={min}
                    max={max}
                    step={step}
                    sx={{ width: stacked ? "100%" : 388, minWidth: 0 }}
                    valueLabelDisplay="auto"
                />
                <TextField
                    value={value}
                    onChange={(e) => {
                        const v = Number(e.target.value);
                        if (!Number.isNaN(v)) {
                            const clamped = Math.min(max, Math.max(min, v));
                            const stepped = Number(
                                (Math.round((clamped - min) / step) * step + min).toFixed(10),
                            );
                            onChange(stepped);
                        }
                    }}
                    type="number"
                    size="small"
                    sx={{ width: 88, flexShrink: 0 }}
                    slotProps={{ htmlInput: { "aria-label": title, min, max, step } }}
                />
            </Box>
        </SettingItemFrame>
    );
}
