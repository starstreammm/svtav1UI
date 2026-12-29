import {
    Box,
    Button,
    Chip,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    Divider,
    MenuItem,
    Stack,
    Tab,
    Tabs,
    TextField,
    Typography,
} from "@mui/material";
import Cloud from "@mui/icons-material/CloudOutlined";
import { Fragment, useId, useState } from "react";
import { type Device, type FleetDevice, deviceName, gib } from "~/hooks/fleet";

export function Abilities({ device }: { device: FleetDevice }) {
    if (device.virtual) {
        return <Chip size="small" color="primary" icon={<Cloud />} label="Translation · OpenAI API" />;
    }
    const { inventory, config } = device;
    const labels: [string, boolean][] = [];
    if (inventory.ffmpeg) labels.push(["SVT-AV1", true]);
    if (inventory.whisper) {
        labels.push(["Whisper · " + config.whisper_device.toUpperCase(), !!config.asr_model.trim()]);
    }
    for (const name of Object.keys(inventory.plugins)) {
        labels.push(["LLM · " + name, config.backend === name && !!config.llm_model.trim()]);
    }
    return (
        <Stack direction="row" sx={{ gap: 1, flexWrap: "wrap", maxWidth: "100%" }}>
            {labels.length ? (
                labels.map(([label, active]) => (
                    <Chip
                        key={label}
                        size="small"
                        label={label}
                        color={active ? "primary" : "default"}
                        title={active ? undefined : "Available but not configured or selected"}
                        sx={
                            active
                                ? undefined
                                : { bgcolor: "action.disabledBackground", color: "text.secondary" }
                        }
                    />
                ))
            ) : (
                <Typography color="text.secondary" variant="body2">
                    No compatible tools detected
                </Typography>
            )}
        </Stack>
    );
}

type Field = [string, string | number];

function Facts({ title, rows }: { title?: string; rows: Field[] }) {
    return (
        <Box>
            {title && (
                <Typography component="h3" variant="subtitle1" sx={{ fontWeight: 650, mb: 1 }}>
                    {title}
                </Typography>
            )}
            <Box
                component="dl"
                sx={{
                    m: 0,
                    display: "grid",
                    gridTemplateColumns: "minmax(0, 1fr) minmax(0, 2fr)",
                    gap: "8px 16px",
                    typography: "body2",
                    "& dt": { color: "text.secondary" },
                    "& dd": { m: 0, fontWeight: 500 },
                }}
            >
                {rows.map(([label, value], index) => (
                    <Fragment key={index}>
                        <dt>{label}</dt>
                        <dd>{value === "" ? "Not reported" : value}</dd>
                    </Fragment>
                ))}
            </Box>
        </Box>
    );
}

// system_profiler uses nested headings; each display or memory bank starts a new group.
function hardwareGroups(output: string, title: string) {
    const groups: { title: string; rows: Field[] }[] = [];
    let group = { title, rows: [] as Field[] };
    const lines = output
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
    for (const line of lines) {
        if (line.endsWith(":")) {
            if (group.rows.length) groups.push(group);
            group = { title: line.slice(0, -1), rows: [] };
            continue;
        }
        // Linux PCI and memory listings, and Windows CIM column output.
        if (/^(H\/W path|Name\s+DriverVersion|Manufacturer\s+PartNumber|[-\s]+$)/i.test(line)) continue;
        const pci = line.match(/^[\da-f:.]+\s+(.+? controller):\s+(.+)/i);
        const memory = line.match(/^(\/\S*)\s+.*?\bmemory\s+(.+)/i);
        const driver = line.match(/^(.+?)\s+(\d+(?:\.\d+){2,})$/);
        const bank = line.match(/^(.+?)\s{2,}(.+?)\s+(\d{7,})\s+(\d+)$/);
        const pair = pci ?? memory ?? line.match(/^([^:]+):\s+(.+)/);
        if (pair) {
            group.rows.push([pair[1], pair[2].replace(/\s+\(UUID: GPU-[^)]+\)$/, "")]);
        } else if (bank) {
            group.rows.push([bank[1], bank[2] + " · " + gib(Number(bank[3])) + " · " + bank[4] + " MHz"]);
        } else if (driver) {
            group.rows.push([driver[1], "Driver " + driver[2]]);
        } else {
            group.rows.push(["Report", line.replace(/\s+/g, " ")]);
        }
    }
    if (group.rows.length) groups.push(group);
    return groups;
}

function Hardware({ device }: { device: Device }) {
    const info = device.inventory;
    const memory = hardwareGroups(info.memory_info, "Memory");
    const [graphics, ...displays] = hardwareGroups(info.gpu, "Graphics");
    const system: Field[] = [
        ["Host", info.name],
        ["OS", info.os],
        ["Processor", info.cpu],
        ["Logical cores", info.cores],
        ["Memory", gib(info.memory)],
    ];
    const unified = memory.length === 1 && memory[0].rows[0][0] === "Memory";
    if (unified) {
        for (const [key, value] of memory[0].rows.slice(1)) {
            system.push(["Memory " + key.toLowerCase(), value]);
        }
    }
    return (
        <Box
            sx={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 330px), 1fr))",
                gap: "20px 36px",
                "& > :nth-of-type(n+3)": { borderTop: 1, borderColor: "divider", pt: 2 },
            }}
        >
            <Facts title="System" rows={system} />
            <Facts title="Graphics" rows={graphics?.rows ?? [["GPU", "No GPU detected"]]} />
            {!unified && memory.map((group, index) => <Facts key={index} {...group} />)}
            {displays.map((group, index) => (
                <Facts key={index} {...group} />
            ))}
        </Box>
    );
}

function Names({ names }: { names: string[] }) {
    return (
        <Box
            component="ul"
            sx={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 165px), 1fr))",
                gap: 0.75,
                m: 0,
                p: 0,
                listStyle: "none",
                fontFamily: "monospace",
                fontSize: 13,
            }}
        >
            {names.map((name) => (
                <li key={name}>{name}</li>
            ))}
        </Box>
    );
}

function Software({ device }: { device: Device }) {
    const { tools, plugins, ffmpeg, whisper, whisper_gpu, whisper_npu } = device.inventory;
    const { presence } = device;
    const ffmpegReport = tools.FFmpeg ?? "";
    const whisperReport = tools.Whisper ?? "";
    const flags =
        ffmpegReport
            .match(/^configuration:\s*(.+)/im)?.[1]
            .trim()
            .split(/\s+(?=--)/) ?? [];
    const encoders = [...(tools.Encoders ?? "").matchAll(/^\s*([VAS])[A-Z.]{5}\s+([^\s=]+)/gm)];
    const libraries: Field[] = [...ffmpegReport.matchAll(/^(lib\w+)\s+([\d. ]+)\s*\/\s*([\d. ]+)/gm)].map(
        ([, name, built, runtime]) => {
            const version = runtime.replaceAll(" ", "");
            const compiled = built.replaceAll(" ", "");
            return [name, compiled === version ? version : version + " (built with " + compiled + ")"];
        },
    );
    const options = tools["Whisper options"] ?? "";
    const switches: Field[] = [...options.matchAll(/(--[\w-]+(?: +[A-Z_]+)?) +(\S.*)$/gm)].map(
        ([, flag, description]) => [flag, description.replace(/^\[ +\] */, "").replace(/ +\]/, "]")],
    );
    const components = (tools["Whisper build"] ?? "")
        .split(/\r?\n/)
        .map(
            (line) =>
                line
                    .trim()
                    .split(/\s+(?:=>|\()/)[0]
                    .split("/")
                    .pop() ?? "",
        )
        .filter((name) => name && !name.endsWith(":"));
    return (
        <Stack spacing={2.5} divider={<Divider />}>
            <Stack spacing={1.5}>
                <Facts
                    title="FFmpeg"
                    rows={[
                        ["Version", ffmpegReport.match(/^ffmpeg version\s+(\S+)/im)?.[1] ?? ""],
                        ["Compiler", ffmpegReport.match(/^built with (.+)/im)?.[1] ?? ""],
                        ["SVT-AV1", ffmpeg ? "Available" : "Not detected"],
                    ]}
                />
                {libraries.length > 0 && (
                    <details>
                        <summary>Linked libraries ({libraries.length})</summary>
                        <Facts rows={libraries} />
                    </details>
                )}
                {flags.length > 0 && (
                    <details>
                        <summary>Build options ({flags.length})</summary>
                        <Names names={flags} />
                    </details>
                )}
                {encoders.length > 0 && (
                    <details>
                        <summary>Encoders ({encoders.length})</summary>
                        {["Video", "Audio", "Subtitle"].map((kind) => {
                            const names = encoders
                                .filter((entry) => entry[1] === kind[0])
                                .map((entry) => entry[2]);
                            if (!names.length) return null;
                            return (
                                <Box key={kind} sx={{ mt: 2 }}>
                                    <Typography variant="subtitle2" gutterBottom>
                                        {kind} ({names.length})
                                    </Typography>
                                    <Names names={names} />
                                </Box>
                            );
                        })}
                    </details>
                )}
            </Stack>
            <Stack spacing={1.5}>
                <Facts
                    title="Whisper"
                    rows={[
                        ["Version", whisperReport.match(/version:?\s+(\S+)/i)?.[1] ?? ""],
                        [
                            "Processing",
                            whisper
                                ? ["CPU", whisper_gpu && "GPU", whisper_npu && "NPU"]
                                      .filter(Boolean)
                                      .join(", ")
                                : "Not detected",
                        ],
                        ["Audio formats", options.match(/^supported audio formats:\s*(.+)/im)?.[1] ?? ""],
                    ]}
                />
                {components.length > 0 && (
                    <details>
                        <summary>Build components</summary>
                        <Names names={[...new Set(components)]} />
                    </details>
                )}
                {switches.length > 0 && (
                    <details>
                        <summary>Command options ({switches.length})</summary>
                        <Facts rows={switches} />
                    </details>
                )}
            </Stack>
            <Facts
                title="Local inference"
                rows={Object.keys(plugins).length ? Object.entries(plugins) : [["Plugins", "None detected"]]}
            />
            {presence && (
                <Facts
                    title="Last file presence check"
                    rows={[
                        ["FFmpeg", presence.ffmpeg ? "Found" : "Missing"],
                        ["Whisper", presence.whisper ? "Found" : "Missing"],
                        ["LLM plugins", presence.llm.join(", ") || "None found"],
                    ]}
                />
            )}
        </Stack>
    );
}

function RawOutput({ device }: { device: Device }) {
    const { memory_info, gpu, tools, plugins } = device.inventory;
    const reports: Record<string, string> = { Memory: memory_info, Graphics: gpu, ...tools };
    for (const [name, report] of Object.entries(plugins)) reports["Plugin · " + name] = report;
    const [source, setSource] = useState("Memory");
    return (
        <Stack spacing={2}>
            <TextField
                select
                size="small"
                label="Report"
                value={source}
                onChange={(e) => setSource(e.target.value)}
            >
                {Object.keys(reports).map((name) => (
                    <MenuItem key={name} value={name}>
                        {name}
                    </MenuItem>
                ))}
            </TextField>
            <Box
                component="pre"
                sx={{
                    m: 0,
                    p: 2,
                    bgcolor: "action.hover",
                    borderRadius: 2,
                    fontSize: 12,
                    lineHeight: 1.6,
                    whiteSpace: "pre-wrap",
                }}
            >
                {reports[source] || "Not reported"}
            </Box>
        </Stack>
    );
}

const tabs = ["Hardware", "Software", "Raw output"];

export default function DeviceInfoDialog({ device, onClose }: { device: FleetDevice; onClose: () => void }) {
    const [tab, setTab] = useState(0);
    const id = useId();
    return (
        <Dialog open fullWidth maxWidth={device.virtual ? "sm" : "md"} onClose={onClose}>
            <DialogTitle sx={{ overflowWrap: "anywhere", pb: 1 }}>
                Device info · {deviceName(device)}
            </DialogTitle>
            <Stack sx={{ px: 3, gap: 1.5, alignItems: "flex-start" }}>
                <Abilities device={device} />
                {!device.virtual && (
                    <Tabs
                        value={tab}
                        onChange={(_, index) => setTab(index)}
                        aria-label="Device information"
                        textColor="inherit"
                        variant="scrollable"
                        sx={{ maxWidth: "100%" }}
                    >
                        {tabs.map((label, index) => (
                            <Tab key={label} id={id + index} aria-controls={id + "-panel"} label={label} />
                        ))}
                    </Tabs>
                )}
            </Stack>
            <DialogContent
                key={tab}
                dividers
                sx={{
                    overflowWrap: "anywhere",
                    height: device.virtual ? "auto" : "min(60vh, 560px)",
                    mt: device.virtual ? 2 : 0,
                    py: 2.5,
                    "& summary": { cursor: "pointer", typography: "body2", fontWeight: 600 },
                    "& details[open] summary": { mb: 1.5 },
                }}
            >
                {device.virtual ? (
                    <Facts
                        rows={[
                            ["Model", device.config.model],
                            ["Base URL", device.config.base_url],
                            ["Device ID", device.id],
                        ]}
                    />
                ) : (
                    <Box role="tabpanel" id={id + "-panel"} aria-labelledby={id + tab} tabIndex={0}>
                        {tab === 0 && <Hardware device={device} />}
                        {tab === 1 && <Software device={device} />}
                        {tab === 2 && <RawOutput device={device} />}
                    </Box>
                )}
            </DialogContent>
            <DialogActions sx={{ px: 3, justifyContent: "space-between", gap: 2 }}>
                {!device.virtual && (
                    <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>
                        Worker ID: {device.id}
                    </Typography>
                )}
                <Button onClick={onClose} sx={{ ml: "auto" }}>
                    Close
                </Button>
            </DialogActions>
        </Dialog>
    );
}
