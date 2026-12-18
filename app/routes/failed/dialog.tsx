import Dialog from "~/components/action_dialog";
import {
    Button,
    DialogActions,
    DialogContent,
    DialogTitle,
    TableContainer,
    Table,
    TableHead,
    TableBody,
    TableRow,
    TableCell,
    Typography,
} from "@mui/material";
import { clearFailedList } from "./function";


export function ClearConfirmDialog({ onClose }: { onClose: (cleared: boolean) => void }) {
    return (
        <Dialog open onClose={() => onClose(false)} >
            <DialogTitle>Are you sure to clear the failed tasks list?</DialogTitle>
            <DialogActions>
                <Button onClick={() => onClose(false)} variant='outlined'>
                    Cancel
                </Button>
                <Button
                    data-dialog-confirm onClick={() => clearFailedList().then(() => onClose(true))}
                    variant='contained'
                    color='error'
                >
                    Clear
                </Button>
            </DialogActions>
        </Dialog >
    );
}

export function ErrorDetailsDialog({ onClose, errors, commands }: {
    onClose: () => void;
    errors: string[];
    commands?: string;
}) {
    return (
        <Dialog open onClose={onClose} maxWidth={false} fullWidth>
            <DialogTitle>Error Details</DialogTitle>
            <DialogContent>
                {commands !== undefined && (
                    <>
                        <Typography variant="subtitle2">FFmpeg command</Typography>
                        <Typography
                            component="pre"
                            variant="body2"
                            sx={{
                                mt: 1,
                                mb: 2,
                                p: 2,
                                bgcolor: "action.hover",
                                fontFamily: "monospace",
                                whiteSpace: "pre-wrap",
                                overflowWrap: "anywhere",
                            }}
                        >
                            {commands || "No command was recorded."}
                        </Typography>
                    </>
                )}
                <TableContainer>
                    <Table stickyHeader>
                        <TableHead>
                            <TableRow>
                                <TableCell>Attempt</TableCell>
                                <TableCell sx={{ width: '100%' }}>Error Message</TableCell>
                            </TableRow>
                        </TableHead>
                        <TableBody>
                            {errors.map((line, index) =>
                                <TableRow key={index}>
                                    <TableCell>{index + 1}</TableCell>
                                    <TableCell sx={{ width: "100%", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                                        {line}
                                    </TableCell>
                                </TableRow>
                            )}
                        </TableBody>
                    </Table>
                </TableContainer>
            </DialogContent>
        </Dialog>
    );
}
