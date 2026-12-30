import {
    Button,
    DialogActions,
    DialogContent,
    DialogTitle,
    Stack,
    TextField,
    Typography,
} from "@mui/material";
import { useState } from "react";
import ActionDialog from "~/components/action_dialog";
import DeviceSettingsFiles, { validProviderUrl } from "~/components/device_settings_files";
import { type VirtualDevice, useFleetAction } from "~/hooks/fleet";

export default function VirtualDeviceDialog({
    device,
    onClose,
}: {
    device?: VirtualDevice;
    onClose: () => void;
}) {
    const action = useFleetAction();
    const [alias, setAlias] = useState(device?.config.alias ?? "");
    const [baseUrl, setBaseUrl] = useState(device?.config.base_url ?? "");
    const [apiKey, setApiKey] = useState("");
    const [model, setModel] = useState(device?.config.model ?? "");
    const validUrl = validProviderUrl(baseUrl);
    const keepKey = device && baseUrl.trim() === device.config.base_url;
    const validKey = /^[!-~]+$/.test(apiKey.trim()) || (keepKey && !apiKey.trim());

    return (
        <ActionDialog open fullWidth onClose={action.isPending ? undefined : onClose}>
            <DialogTitle>{device ? "Virtual device settings" : "Add virtual device"}</DialogTitle>
            <DialogContent dividers>
                <Stack sx={{ gap: 2.5 }}>
                    <Typography variant="body2" color="text.secondary">
                        The manager sends subtitle text to this OpenAI-compatible API for translation. No
                        worker installation is needed. Settings files never include the API key.
                    </Typography>
                    <TextField
                        autoFocus
                        label="Device name"
                        value={alias}
                        onChange={(event) => setAlias(event.target.value)}
                    />
                    <TextField
                        label="Base URL"
                        type="url"
                        placeholder="https://api.openai.com/v1"
                        value={baseUrl}
                        error={!!baseUrl && !validUrl}
                        helperText={
                            baseUrl && !validUrl
                                ? "Use an HTTP or HTTPS URL without credentials, query or fragment."
                                : "Include the API version if required. The manager appends /chat/completions."
                        }
                        onChange={(event) => setBaseUrl(event.target.value)}
                    />
                    <TextField
                        label="API key"
                        type="password"
                        autoComplete="new-password"
                        value={apiKey}
                        error={!!apiKey && !validKey}
                        helperText={
                            apiKey && !validKey
                                ? "Use a key without spaces or non-ASCII characters."
                                : keepKey
                                  ? "Leave blank to keep the saved key."
                                  : "Stored on the manager."
                        }
                        onChange={(event) => setApiKey(event.target.value)}
                    />
                    <TextField
                        label="Model ID"
                        value={model}
                        onChange={(event) => setModel(event.target.value)}
                    />
                </Stack>
            </DialogContent>
            <DialogActions sx={{ flexWrap: "wrap", rowGap: 1 }}>
                <DeviceSettingsFiles
                    config={{ alias, base_url: baseUrl, model }}
                    disabled={action.isPending}
                    onImport={(draft) => {
                        setAlias(draft.alias);
                        setBaseUrl(draft.base_url);
                        setModel(draft.model);
                        setApiKey("");
                    }}
                />
                <Button variant="outlined" color="error" disabled={action.isPending} onClick={onClose}>
                    Cancel
                </Button>
                <Button
                    variant="contained"
                    data-dialog-confirm
                    loading={action.isPending}
                    disabled={!alias.trim() || !validUrl || !validKey || !model.trim()}
                    onClick={() =>
                        action.mutate(
                            {
                                path: device ? `devices/virtual/${device.id}` : "devices/virtual",
                                method: device ? "put" : "post",
                                json: { alias, base_url: baseUrl.trim(), api_key: apiKey.trim(), model },
                            },
                            { onSuccess: onClose },
                        )
                    }
                >
                    {device ? "Save" : "Add virtual device"}
                </Button>
            </DialogActions>
        </ActionDialog>
    );
}
