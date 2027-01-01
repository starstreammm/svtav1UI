import {
    Button,
    DialogTitle,
    DialogContent,
    DialogActions,
    TableContainer,
    Table,
    TableHead,
    TableBody,
    TableRow,
    TableCell,
    Checkbox,
} from "@mui/material";
import { useState } from "react";
import Dialog from "~/components/action_dialog";
import { RotateSelector } from "~/components/select";
import { SettingItemFrame } from "~/components/settings/frame";
import { FileIndex } from "~/components/task_info";

type Rotation = { path: string; rotate: number | null };
type RotationRow = Rotation & { checked: boolean };

export default function RotateSetting({
    kind,
    files,
    onApply,
}: {
    kind: "Image" | "Video";
    files: Rotation[];
    onApply: (rotations: Map<string, number | null>) => void;
}) {
    const [draft, setDraft] = useState<RotationRow[]>([]);
    const selected = draft.filter((row) => row.checked);
    const allSelected = selected.length === draft.length;
    const batchRotate =
        selected.length && selected.every((row) => row.rotate === selected[0].rotate)
            ? selected[0].rotate
            : "";
    const close = () => setDraft([]);
    const selectAll = (checked: boolean) => setDraft(draft.map((row) => ({ ...row, checked })));
    const updateRow = (file: RotationRow, change: { checked: boolean } | { rotate: number | null }) =>
        setDraft(draft.map((row) => (row === file ? { ...row, ...change } : row)));

    return (
        <SettingItemFrame title="Rotate" desc={`Rotate individual ${kind.toLowerCase()}s or a selection.`}>
            <Button
                variant="contained"
                disabled={!files.length}
                onClick={() => setDraft(files.map(({ path, rotate }) => ({ path, rotate, checked: false })))}
            >
                Open rotate dialog
            </Button>
            {draft.length > 0 && (
                <Dialog open onClose={close} fullWidth maxWidth="md">
                    <DialogTitle
                        sx={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}
                    >
                        Rotate {kind.toLowerCase()}s
                        {selected.length > 0 && <Button onClick={() => selectAll(false)}>Unselect</Button>}
                    </DialogTitle>
                    <DialogContent sx={{ p: 0 }}>
                        <TableContainer>
                            <Table stickyHeader size="small">
                                <TableHead>
                                    <TableRow>
                                        <TableCell>
                                            <Checkbox
                                                checked={allSelected}
                                                indeterminate={selected.length > 0 && !allSelected}
                                                onChange={(_, checked) => selectAll(checked)}
                                                slotProps={{
                                                    input: {
                                                        "aria-label": `Select all ${kind.toLowerCase()}s to rotate`,
                                                    },
                                                }}
                                            />
                                        </TableCell>
                                        <TableCell>Index</TableCell>
                                        <TableCell sx={{ width: "100%" }}>{kind}</TableCell>
                                        <TableCell>
                                            {selected.length > 0 ? (
                                                <RotateSelector
                                                    value={batchRotate}
                                                    onChange={(rotate) =>
                                                        setDraft(
                                                            draft.map((row) =>
                                                                row.checked ? { ...row, rotate } : row,
                                                            ),
                                                        )
                                                    }
                                                    small
                                                />
                                            ) : (
                                                "Rotate"
                                            )}
                                        </TableCell>
                                    </TableRow>
                                </TableHead>
                                <TableBody>
                                    {draft.map((file, index) => (
                                        <TableRow key={file.path}>
                                            <TableCell>
                                                <Checkbox
                                                    checked={file.checked}
                                                    onChange={(_, checked) => updateRow(file, { checked })}
                                                    slotProps={{
                                                        input: {
                                                            "aria-label": `Select ${kind.toLowerCase()} ${index + 1}: ${file.path}`,
                                                        },
                                                    }}
                                                />
                                            </TableCell>
                                            <TableCell>
                                                <FileIndex position={index + 1} />
                                            </TableCell>
                                            <TableCell sx={{ width: "100%", overflowWrap: "anywhere" }}>
                                                {file.path}
                                            </TableCell>
                                            <TableCell>
                                                <RotateSelector
                                                    value={file.rotate}
                                                    onChange={(rotate) => updateRow(file, { rotate })}
                                                    small
                                                />
                                            </TableCell>
                                        </TableRow>
                                    ))}
                                </TableBody>
                            </Table>
                        </TableContainer>
                    </DialogContent>
                    <DialogActions>
                        <Button variant="outlined" color="error" onClick={close}>
                            Cancel
                        </Button>
                        <Button
                            variant="contained"
                            data-dialog-confirm
                            onClick={() => {
                                onApply(new Map(draft.map(({ path, rotate }) => [path, rotate])));
                                close();
                            }}
                        >
                            Apply
                        </Button>
                    </DialogActions>
                </Dialog>
            )}
        </SettingItemFrame>
    );
}
