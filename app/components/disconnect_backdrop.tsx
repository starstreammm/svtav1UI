import { Backdrop, Typography } from "@mui/material";

export default function DisconnectBackdrop({ open }: { open: boolean }) {
    return (
        <Backdrop
            open={open}
            sx={{
                color: "#fff",
                flexDirection: "column",
                display: "flex",
                justifyContent: "space-evenly",
                alignItems: "center",
                zIndex: 9999,
            }}
            role="alert"
        >
            <Typography variant="h3">
                Manager unavailable. Retrying automatically…
            </Typography>
        </Backdrop>
    );
}
