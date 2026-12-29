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

export function ErrorDetailsDialog({ onClose, errors }: { onClose: () => void; errors: string[] }) {
    return (
        <Dialog open onClose={onClose} maxWidth={false} fullWidth>
            <DialogTitle>Error Details</DialogTitle>
            <DialogContent>
                <TableContainer>
                    <Table stickyHeader>
                        <TableHead>
                            <TableRow>
                                <TableCell>Attempt</TableCell>
                                <TableCell sx={{ width: "100%" }}>Error Message</TableCell>
                            </TableRow>
                        </TableHead>
                        <TableBody>
                            {errors.map((line, index) => (
                                <TableRow key={index}>
                                    <TableCell>{index + 1}</TableCell>
                                    <TableCell
                                        sx={{
                                            width: "100%",
                                            whiteSpace: "pre-wrap",
                                            overflowWrap: "anywhere",
                                        }}
                                    >
                                        {line}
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
