import Dialog from "~/components/action_dialog";
import {
    DialogContent,
    DialogTitle,
    TableContainer,
    Table,
    TableHead,
    TableBody,
    TableRow,
    TableCell,
} from "@mui/material";

export function ErrorDetailsDialog({
    onClose,
    errors,
}: {
    onClose: () => void;
    errors: { stage: string; attempt: number; message: string }[];
}) {
    return (
        <Dialog open onClose={onClose} maxWidth={false} fullWidth>
            <DialogTitle>Error Details</DialogTitle>
            <DialogContent>
                <TableContainer>
                    <Table stickyHeader>
                        <TableHead>
                            <TableRow>
                                <TableCell>Stage</TableCell>
                                <TableCell>Attempt</TableCell>
                                <TableCell sx={{ width: "100%" }}>Error Message</TableCell>
                            </TableRow>
                        </TableHead>
                        <TableBody>
                            {errors.map(({ stage, attempt, message }) => (
                                <TableRow key={`${stage}-${attempt}`}>
                                    <TableCell>{stage}</TableCell>
                                    <TableCell>{attempt}</TableCell>
                                    <TableCell
                                        sx={{
                                            width: "100%",
                                            whiteSpace: "pre-wrap",
                                            overflowWrap: "anywhere",
                                        }}
                                    >
                                        {message}
                                    </TableCell>
                                </TableRow>
                            ))}
                        </TableBody>
                    </Table>
                </TableContainer>
            </DialogContent>
        </Dialog>
    );
}
