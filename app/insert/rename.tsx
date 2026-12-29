import Dialog, { ConfirmButton } from "~/components/action_dialog";
import {
    DialogTitle,
    DialogContent,
    DialogActions,
    Button,
    Box,
    Typography,
    Tabs,
    Tab,
    TextField,
    Checkbox,
    Select,
    MenuItem,
    Divider,
    TableContainer,
    Table,
    TableHead,
    TableRow,
    TableCell,
    TableBody,
} from "@mui/material";

import { useState } from "react";
import UndoRoundedIcon from "@mui/icons-material/UndoRounded";
import DriveFileRenameOutlineRoundedIcon from "@mui/icons-material/DriveFileRenameOutlineRounded";
import useLocalStorage from "~/hooks/storage";
import { ColumnWidth, NobarOverflow } from "~/components/frame";
import { pushError } from "~/components/error_popout";

export function defaultStem(path: string) {
    return path.slice(path.lastIndexOf("/") + 1).replace(/\.[^/.]+$/, "");
}

export function RenameActions({
    getNames,
    onRename,
    onReset,
}: {
    getNames: () => string[];
    onRename: (names: string[]) => void;
    onReset: () => void;
}) {
    const [names, setNames] = useState<string[] | null>(null);
    return (
        <>
            <ConfirmButton
                size="small"
                variant="outlined"
                color="secondary"
                aria-label="Reset Default Name"
                title="Reset Default Name"
                startIcon={<UndoRoundedIcon />}
                question="Reset all files to their default names? This cannot be undone."
                onConfirm={onReset}
            >
                <span className="rename-label">Reset Default Name</span>
            </ConfirmButton>
            <Button
                size="small"
                variant="contained"
                aria-label="Batch Rename"
                title="Batch Rename"
                startIcon={<DriveFileRenameOutlineRoundedIcon />}
                onClick={() => {
                    try {
                        setNames(getNames());
                    } catch (error) {
                        pushError(error, "Batch rename");
                    }
                }}
            >
                <span className="rename-label">Batch Rename</span>
            </Button>
            {names && <BatchRenameDialog files={names} onClose={() => setNames(null)} onRename={onRename} />}
        </>
    );
}

const RenameType = ["Replace Text", "Regex Replace", "Add Text", "Format"] as const;
const formatKeys = ["Name and Index", "Name and Counter"] as const;

function BatchRenameDialog({
    files,
    onClose,
    onRename,
}: {
    files: string[];
    onClose: () => void;
    onRename: (names: string[]) => void;
}) {
    const [type, setType] = useLocalStorage("renameType", 0);
    const [selected, setSelected] = useState(() => files.map(() => true));
    const selectedCount = selected.filter(Boolean).length;
    const [search, setSearch] = useLocalStorage("renameReplaceOrg", "");
    const [replacement, setReplacement] = useLocalStorage("renameReplaceDest", "");
    const [maxReplace, setMaxReplace] = useLocalStorage("renameReplaceMax", "-1");
    const limit = Number(maxReplace);
    const [pattern, setPattern] = useLocalStorage("renameRegexPattern", "");
    const [regexReplacement, setRegexReplacement] = useLocalStorage("renameRegexReplacement", "");
    const [where, setWhere] = useLocalStorage("renameAddTextWhere", "before name");
    const [text, setText] = useLocalStorage("renameAddText", "");
    const [position, setPosition] = useLocalStorage("renameFormatWhere", "after");
    const [format, setFormat] = useLocalStorage("renameFormatType", "Name and Index");
    const [useCustomText, setUseCustomText] = useLocalStorage("renameFormatUseCustomText", true);
    const [customText, setCustomText] = useLocalStorage("renameFormatCustomText", "OutputFile");
    const [start, setStart] = useState(format === "Name and Counter" ? "001" : "1");

    let regex: RegExp | undefined;
    let error: string | undefined;
    if (type === 1) {
        try {
            regex = new RegExp(pattern, "g");
        } catch (cause) {
            error = String(cause);
        }
    }
    if (type === 3 && (!start.trim() || !Number.isFinite(Number(start)))) {
        error = "Enter a finite start number.";
    }

    function rename(name: string, index: number) {
        if (regex) return name.replace(regex, regexReplacement);
        if (type === 2) return where === "before name" ? text + name : name + text;
        if (type === 3) {
            const stem = useCustomText ? customText : name;
            const width = format === "Name and Counter" ? start.length : 0;
            const number = String(Number(start) + index).padStart(width, "0");
            return position === "before" ? number + stem : stem + number;
        }
        if (!(limit > 0)) return name.replaceAll(search, replacement);
        if (!search) return name;
        let count = 0;
        return name.replaceAll(search, (match) => (count++ < limit ? replacement : match));
    }

    // Preview and commit the same stems, numbering only selected rows.
    let renameIndex = 0;
    const renamed = files.map((name, index) =>
        selected[index] && !error ? rename(name, renameIndex++) || name : name,
    );

    return (
        <Dialog open onClose={onClose} maxWidth="md" fullWidth>
            <DialogTitle>
                <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                    Batch Rename
                    <Tabs
                        value={type}
                        onChange={(_, v) => setType(v)}
                        sx={{
                            "& .MuiTab-root": {
                                textTransform: "none",
                            },
                        }}
                    >
                        {RenameType.map((t, index) => (
                            <Tab key={t} label={t} value={index} />
                        ))}
                    </Tabs>
                </Box>
            </DialogTitle>
            <Divider />
            <DialogContent sx={{ display: "flex", gap: 1, height: "73vh" }}>
                <ColumnWidth width="50%" gap={3}>
                    {(type === 0 || type === 1) && (
                        <>
                            <TitledItem title={type === 0 ? "Original Text" : "Regex Pattern"}>
                                <TextField
                                    value={type === 0 ? search : pattern}
                                    onChange={(event) =>
                                        (type === 0 ? setSearch : setPattern)(event.target.value)
                                    }
                                    error={!!error}
                                    helperText={error}
                                />
                            </TitledItem>
                            <TitledItem title="Replacement Text">
                                <TextField
                                    value={type === 0 ? replacement : regexReplacement}
                                    onChange={(event) =>
                                        (type === 0 ? setReplacement : setRegexReplacement)(
                                            event.target.value,
                                        )
                                    }
                                />
                            </TitledItem>
                            {type === 0 && (
                                <TitledItem title="Max Replace (-1 for unlimited)">
                                    <TextField
                                        type="number"
                                        value={maxReplace}
                                        onChange={(event) => setMaxReplace(event.target.value)}
                                    />
                                </TitledItem>
                            )}
                        </>
                    )}
                    {type === 2 && (
                        <>
                            <TitledItem title="Where">
                                <Select value={where} onChange={(event) => setWhere(event.target.value)}>
                                    <MenuItem value="before name">before name</MenuItem>
                                    <MenuItem value="after name">after name</MenuItem>
                                </Select>
                            </TitledItem>
                            <TitledItem title="Add Text">
                                <TextField value={text} onChange={(event) => setText(event.target.value)} />
                            </TitledItem>
                        </>
                    )}
                    {type === 3 && (
                        <>
                            <Box sx={{ display: "flex", gap: 1 }}>
                                <TitledItem title="Where" width="50%">
                                    <Select
                                        value={position}
                                        onChange={(event) => setPosition(event.target.value)}
                                    >
                                        <MenuItem value="before">before</MenuItem>
                                        <MenuItem value="after">after</MenuItem>
                                    </Select>
                                </TitledItem>
                                <TitledItem title="Name Format" width="50%">
                                    <Select
                                        value={format}
                                        onChange={(event) => {
                                            setFormat(event.target.value);
                                            setStart(event.target.value === "Name and Counter" ? "001" : "1");
                                        }}
                                    >
                                        {formatKeys.map((key) => (
                                            <MenuItem key={key} value={key}>
                                                {key}
                                            </MenuItem>
                                        ))}
                                    </Select>
                                </TitledItem>
                            </Box>
                            <Box sx={{ display: "flex", alignItems: "center" }}>
                                <Checkbox
                                    checked={useCustomText}
                                    onChange={(_, checked) => setUseCustomText(checked)}
                                />
                                <Typography sx={{ whiteSpace: "nowrap", mr: 3 }}>Custom Text:</Typography>
                                <TextField
                                    disabled={!useCustomText}
                                    value={customText}
                                    onChange={(event) => setCustomText(event.target.value)}
                                    fullWidth
                                />
                            </Box>
                            <TitledItem title="Start Numbers at">
                                <TextField
                                    value={start}
                                    onChange={(event) => setStart(event.target.value)}
                                    error={!!error}
                                    helperText={error}
                                />
                            </TitledItem>
                        </>
                    )}
                </ColumnWidth>
                <Divider orientation="vertical" flexItem />
                <ColumnWidth>
                    <TableContainer component={NobarOverflow}>
                        <Table
                            stickyHeader
                            size="small"
                            sx={{
                                width: "100%",
                                tableLayout: "auto",

                                "& .no-wrap": {
                                    whiteSpace: "nowrap",
                                },

                                "& .name": {
                                    width: "50%",
                                    overflowWrap: "anywhere",
                                    wordBreak: "break-word",
                                },
                            }}
                        >
                            <TableHead>
                                <TableRow>
                                    <TableCell padding="checkbox">
                                        <Checkbox
                                            checked={files.length > 0 && selectedCount === files.length}
                                            indeterminate={selectedCount > 0 && selectedCount < files.length}
                                            disabled={files.length === 0}
                                            onChange={(_, checked) => setSelected(files.map(() => checked))}
                                            slotProps={{
                                                input: { "aria-label": "Select all files to rename" },
                                            }}
                                        />
                                    </TableCell>
                                    <TableCell align="center" className="no-wrap">
                                        Index
                                    </TableCell>
                                    <TableCell className="name">Original</TableCell>
                                    <TableCell className="name">Renamed</TableCell>
                                </TableRow>
                            </TableHead>
                            <TableBody>
                                {files.map((name, index) => (
                                    <TableRow key={index}>
                                        <TableCell padding="checkbox">
                                            <Checkbox
                                                checked={selected[index] ?? false}
                                                onChange={(_, checked) =>
                                                    setSelected((previous) =>
                                                        previous.map((value, row) =>
                                                            row === index ? checked : value,
                                                        ),
                                                    )
                                                }
                                                slotProps={{
                                                    input: {
                                                        "aria-label": `Rename file ${index + 1}: ${name}`,
                                                    },
                                                }}
                                            />
                                        </TableCell>
                                        <TableCell align="center" className="no-wrap">
                                            {index + 1}
                                        </TableCell>
                                        <TableCell className="name">{name}</TableCell>
                                        <TableCell className="name">{renamed[index]}</TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    </TableContainer>
                </ColumnWidth>
            </DialogContent>
            <DialogActions sx={{ p: 0 }}>
                <Box sx={{ display: "flex", justifyContent: "end", gap: 1.8, p: 1.8 }}>
                    <Button variant="outlined" color="error" onClick={onClose}>
                        Cancel
                    </Button>
                    <Button
                        variant="contained"
                        data-dialog-confirm
                        onClick={() => {
                            onRename(renamed);
                            onClose();
                        }}
                        disabled={!!error || selectedCount === 0}
                    >
                        Rename
                    </Button>
                </Box>
            </DialogActions>
        </Dialog>
    );
}

function TitledItem({
    title,
    width,
    children,
}: {
    title: string;
    width?: string | number;
    children: React.ReactNode;
}) {
    return (
        <Box
            sx={{
                display: "flex",
                flexDirection: "column",
                width: width,
                gap: 1,
            }}
        >
            <Typography>{title}:</Typography>
            {children}
        </Box>
    );
}
