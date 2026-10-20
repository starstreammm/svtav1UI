import Dialog from "~/components/action_dialog";
import {
    Button,
    Box,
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

import { useState, type Dispatch, type SetStateAction } from "react";

import type { ImageInfo } from "~/models/task";
import { RotateSelector } from "~/components/select";




export default function RotateImageDialog({ onClose, images, setImages }: {
    onClose: () => void;
    images: ImageInfo[];
    setImages: Dispatch<SetStateAction<ImageInfo[]>>;
}) {
    const [rotates, setRotates] = useState<[number | null, boolean][]>(images.map(image => [image.rotate, false]));
    const selectedRotates = rotates.filter(([, checked]) => checked);
    const hasSelection = selectedRotates.length > 0;
    const selectAll = hasSelection && selectedRotates.length === rotates.length;
    const batchRotate = hasSelection && selectedRotates.every(([rotate]) => rotate === selectedRotates[0][0])
        ? selectedRotates[0][0]
        : "";


    return (
        <Dialog open onClose={onClose} fullWidth maxWidth="md">
            <DialogTitle sx={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                Rotate Images
                {hasSelection &&
                    <Button
                        onClick={() => setRotates(previous => previous.map(([rotate]) => [rotate, false]))}
                    >
                        Unselect all
                    </Button>
                }
            </DialogTitle>
            <DialogContent sx={{ p: 0 }}>
                <TableContainer>
                    <Table stickyHeader size="small">
                        <TableHead>
                            <TableRow>
                                <TableCell>
                                    <Checkbox
                                        checked={selectAll}
                                        indeterminate={hasSelection && !selectAll}
                                        disabled={rotates.length === 0}
                                        onChange={(_, checked) => setRotates(previous =>
                                            previous.map(([rotate]) => [rotate, checked]))}
                                        slotProps={{ input: { "aria-label": "Select all images to rotate" } }}
                                    />
                                </TableCell>
                                <TableCell>Index</TableCell>
                                <TableCell sx={{ width: "100%" }}>Image</TableCell>
                                <TableCell>
                                    {hasSelection
                                        ? <RotateSelector
                                            value={batchRotate}
                                            onChange={(value) => {
                                                setRotates(previous => previous.map(([rotate, checked]) =>
                                                    [checked ? value : rotate, checked]));
                                            }}
                                            small
                                        />
                                        : "Rotate"
                                    }
                                </TableCell>
                            </TableRow>
                        </TableHead>
                        <TableBody>
                            {images.map((image, index) =>
                                <TableRow key={image.path}>
                                    <TableCell>
                                        <Checkbox
                                            checked={rotates[index][1]}
                                            onChange={(_, checked) => setRotates(previous =>
                                                previous.map(([rotate, selected], row) =>
                                                    [rotate, row === index ? checked : selected]))}
                                            slotProps={{ input: { "aria-label": `Select image ${index + 1}: ${image.path}` } }}
                                        />
                                    </TableCell>
                                    <TableCell>{index + 1}</TableCell>
                                    <TableCell sx={{ width: "100%", wordWrap: "anywhere" }}>
                                        {image.path}
                                    </TableCell>
                                    <TableCell>
                                        <RotateSelector
                                            value={rotates[index][0]}
                                            onChange={(value) => {
                                                setRotates(previous => previous.map(([rotate, checked], row) =>
                                                    [row === index ? value : rotate, checked]));
                                            }}
                                            small
                                        />
                                    </TableCell>
                                </TableRow>
                            )}
                        </TableBody>
                    </Table>
                </TableContainer>
            </DialogContent>
            <DialogActions>
                <Box sx={{ display: "flex", gap: 1 }}>
                    <Button
                        variant="outlined"
                        color="error"
                        onClick={() => onClose()}
                    >
                        Cancel
                    </Button>
                    <Button
                        variant="contained"
                        color="primary"
                        data-dialog-confirm onClick={() => {
                            setImages(images.map((image, index) => ({
                                ...image,
                                rotate: rotates[index][0],
                            })));
                            onClose();
                        }}
                    >
                        Apply
                    </Button>
                </Box>
            </DialogActions>
        </Dialog>
    )
}
