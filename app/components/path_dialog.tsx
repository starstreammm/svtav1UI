import {
    Alert,
    Breadcrumbs,
    Button,
    DialogActions,
    DialogContent,
    DialogTitle,
    IconButton,
    InputAdornment,
    LinearProgress,
    Link,
    List,
    ListItemButton,
    ListItemIcon,
    ListItemText,
    Stack,
    TextField,
    Typography,
} from "@mui/material";
import Back from "@mui/icons-material/ArrowBackRounded";
import CreateFolder from "@mui/icons-material/CreateNewFolderOutlined";
import Folder from "@mui/icons-material/FolderOutlined";
import File from "@mui/icons-material/InsertDriveFileOutlined";
import Refresh from "@mui/icons-material/RefreshRounded";
import { useEffect, useState } from "react";
import Dialog from "~/components/action_dialog";
import { pushError } from "~/components/error_popout";
import { api } from "~/hooks/api";
import { deviceName, type Device } from "~/hooks/fleet";
import type { ApiPath } from "~/models/settings";

type Output = "output" | "multi-output";
type Purpose = "input" | Output | "model";
type Media = "video" | "image" | "subtitle";

function lastDirectory(purpose: Purpose, device: string, signal: AbortSignal) {
    return api
        .get("path/last", { searchParams: { purpose, device }, signal, cache: "no-store" })
        .json<string | null>();
}

export function useOutputDirectory(purpose: Output, initial?: string) {
    const [directory, setDirectory] = useState({ purpose, path: initial });
    const value = initial !== undefined || directory.purpose === purpose ? directory.path : undefined;

    useEffect(() => {
        if (value !== undefined) return;
        const controller = new AbortController();
        const { signal } = controller;
        lastDirectory(purpose, "manager", signal)
            .then((path) => {
                if (!signal.aborted) setDirectory({ purpose, path: path ?? "" });
            })
            .catch((error) => {
                if (!signal.aborted) pushError(error, "Load output folder");
            });
        return () => controller.abort();
    }, [purpose, value]);

    return {
        purpose,
        value: value ?? "",
        onChange: (path: string) => setDirectory({ purpose, path }),
    };
}

type Field =
    | { purpose: "model"; device: Device; allowFolder?: boolean }
    | { purpose: "prefix"; device?: Device }
    | { purpose: Output };

export function PathField(
    props: Field & {
        label: string;
        value: string;
        onChange: (path: string) => void;
    },
) {
    const [open, setOpen] = useState(false);
    const { label, value, onChange } = props;
    const editable = props.purpose === "model" || props.purpose === "prefix";
    const browse = () => setOpen(true);

    return (
        <>
            <TextField
                fullWidth
                size={props.purpose === "prefix" ? "small" : "medium"}
                autoComplete="off"
                label={label}
                value={value}
                helperText={!editable && !value ? "Choose an output folder." : undefined}
                onChange={editable ? (event) => onChange(event.target.value) : undefined}
                onClick={editable ? undefined : browse}
                onKeyDown={(event) => {
                    if (!editable && (event.key === "Enter" || event.key === " ")) {
                        event.preventDefault();
                        browse();
                    }
                }}
                slotProps={{
                    input: {
                        readOnly: !editable,
                        endAdornment: (
                            <InputAdornment position="end">
                                <IconButton
                                    aria-label={"Browse " + label}
                                    disabled={editable && props.device?.online === false}
                                    onClick={browse}
                                >
                                    <Folder />
                                </IconButton>
                            </InputAdornment>
                        ),
                    },
                }}
            />
            {open && <PathDialog {...props} onClose={() => setOpen(false)} onSelect={onChange} />}
        </>
    );
}

type DialogProps = {
    label: string;
    onClose: () => void;
    onSelect: (path: string, files?: string[]) => void;
} & ({ purpose: "input"; filter: Media } | (Field & { value: string }));

export default function PathDialog(props: DialogProps) {
    const { label, purpose, onSelect, onClose } = props;
    const device = props.purpose === "model" || props.purpose === "prefix" ? props.device : null;
    const deviceId = device?.id ?? "manager";
    const windows = device?.inventory.os.toLowerCase().includes("windows");
    const output = purpose === "output" || purpose === "multi-output";
    const folderOnly = output || purpose === "prefix";
    const filter = props.purpose === "input" ? props.filter : device ? "model" : "";
    const [folder, setFolder] = useState<string | null>(() => {
        if (props.purpose === "input" || props.purpose === "model") return null;
        if (props.purpose === "prefix") {
            const value = windows ? "/" + props.value.replaceAll("\\", "/") : props.value;
            return value.startsWith("/") ? value.replace(/\/+$/, "") || "/" : "/";
        }
        return props.value.replace(/\/+$/, "") || "/";
    });
    const modelPath = props.purpose === "model" ? props.value : "";
    const [listing, setListing] = useState<ApiPath | null>(null);
    const [failed, setFailed] = useState(false);
    const [refresh, setRefresh] = useState(0);
    const [busy, setBusy] = useState(false);
    const [newFolder, setNewFolder] = useState<string | null>(null);

    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;
        async function load() {
            if (folder === null) {
                if (purpose === "prefix") return;
                const saved = await lastDirectory(purpose, deviceId, signal);
                const current = windows ? "/" + modelPath.replaceAll("\\", "/") : modelPath;
                const parent = current.startsWith("/")
                    ? current.slice(0, current.lastIndexOf("/")).replace(/\/{2,}/g, "/")
                    : "";
                if (!signal.aborted) setFolder(saved ?? (parent || "/"));
                return;
            }
            const data = await api
                .get("path/ls", {
                    searchParams: { device: deviceId, path: folder, filter },
                    cache: "no-store",
                    signal,
                })
                .json<ApiPath>();
            if (!signal.aborted) setListing(purpose === "prefix" ? { ...data, file: [] } : data);
        }
        load().catch((error) => {
            if (signal.aborted) return;
            setFailed(true);
            pushError(error, "Read folder");
        });
        return () => controller.abort();
    }, [deviceId, purpose, filter, folder, refresh, modelPath, windows]);

    const navigate = (path: string | null) => {
        setListing(null);
        setFailed(false);
        setNewFolder(null);
        setFolder(path);
        if (path === folder) setRefresh((count) => count + 1);
    };

    const path = folder ?? "/";
    const prefix = path === "/" ? "/" : path + "/";
    const parts = path.split("/").filter(Boolean);
    const parent = path.slice(0, path.lastIndexOf("/")) || "/";
    const canChoose =
        props.purpose === "model"
            ? props.allowFolder && path !== "/" && !/^\/[A-Za-z]:$/.test(path)
            : !(windows && path === "/");

    const selectionReady = folderOnly ? folder !== null && !failed : listing !== null;
    const choose = async (file?: string) => {
        if (!selectionReady) return;
        if (purpose === "prefix") {
            onClose();
            onSelect(windows ? prefix.slice(1) : prefix);
            return;
        }
        setBusy(true);
        try {
            await api.put("path/last", { searchParams: { purpose, device: deviceId }, json: path });
        } catch (error) {
            setBusy(false);
            pushError(error, "Save folder");
            return;
        }
        const selected = file ? prefix + file : path;
        // Worker settings use native drive paths, not the virtual drive-list root.
        const native = windows ? selected.slice(1) : selected;
        onClose();
        onSelect(native, !file && purpose === "input" ? listing?.file : undefined);
    };

    const create = async () => {
        setBusy(true);
        const target = prefix + newFolder;
        try {
            await api.get("path/mkdir", { searchParams: { path: target }, cache: "no-store" });
            navigate(target);
        } catch (error) {
            pushError(error, "Create folder");
        } finally {
            setBusy(false);
        }
    };

    return (
        <Dialog open fullWidth onClose={busy ? undefined : onClose}>
            <DialogTitle>
                {label} · {device ? deviceName(device) : "Manager"}
            </DialogTitle>
            <DialogContent dividers>
                <Stack direction="row" sx={{ alignItems: "center", gap: 1, mb: 1 }}>
                    <IconButton
                        size="small"
                        aria-label="Parent folder"
                        disabled={busy || path === "/"}
                        onClick={() => navigate(parent)}
                    >
                        <Back fontSize="small" />
                    </IconButton>
                    <Breadcrumbs
                        aria-label="Full path"
                        maxItems={parts.length + 1}
                        sx={{
                            flex: 1,
                            minWidth: 0,
                            overflowWrap: "anywhere",
                            "& .MuiBreadcrumbs-separator:nth-child(2)": { display: "none" },
                            "& .MuiBreadcrumbs-li": { minWidth: 0 },
                        }}
                    >
                        {["/", ...parts].map((name, index) => (
                            <Link
                                component="button"
                                key={index}
                                disabled={busy}
                                aria-current={index === parts.length ? "location" : undefined}
                                underline="hover"
                                color={index === parts.length ? "text.primary" : "primary"}
                                onClick={() => navigate("/" + parts.slice(0, index).join("/"))}
                            >
                                {name}
                            </Link>
                        ))}
                    </Breadcrumbs>
                    <IconButton
                        size="small"
                        aria-label="Refresh folder"
                        disabled={busy}
                        onClick={() => navigate(folder)}
                    >
                        <Refresh fontSize="small" />
                    </IconButton>
                    {output && (
                        <IconButton
                            size="small"
                            aria-label="New folder"
                            disabled={busy || !listing}
                            onClick={() => setNewFolder("")}
                        >
                            <CreateFolder fontSize="small" />
                        </IconButton>
                    )}
                </Stack>
                {newFolder !== null && (
                    <Stack direction="row" sx={{ gap: 1, my: 1 }}>
                        <TextField
                            autoFocus
                            fullWidth
                            size="small"
                            label="Folder name"
                            value={newFolder}
                            disabled={busy}
                            onChange={(event) => setNewFolder(event.target.value)}
                        />
                        <Button disabled={busy} onClick={() => setNewFolder(null)}>
                            Cancel
                        </Button>
                        <Button
                            data-dialog-confirm
                            disabled={busy || !newFolder.trim() || /[/\0]|^\.{1,2}$/.test(newFolder)}
                            onClick={create}
                        >
                            Create
                        </Button>
                    </Stack>
                )}
                {!listing && !failed && <LinearProgress aria-label="Reading folder" />}
                {failed && (
                    <Alert severity="error" action={<Button onClick={() => navigate(folder)}>Retry</Button>}>
                        Could not read this folder. Try again or choose another folder.
                    </Alert>
                )}
                <List dense key={path} sx={{ height: "40vh", overflow: "auto", overflowWrap: "anywhere" }}>
                    {listing?.dir.map((name) => (
                        <ListItemButton key={name} disabled={busy} onClick={() => navigate(prefix + name)}>
                            <ListItemIcon>
                                <Folder />
                            </ListItemIcon>
                            <ListItemText primary={name} />
                        </ListItemButton>
                    ))}
                    {listing?.file.map((name) => (
                        <ListItemButton key={name} disabled={busy} onClick={() => choose(name)}>
                            <ListItemIcon>
                                <File />
                            </ListItemIcon>
                            <ListItemText primary={name} />
                        </ListItemButton>
                    ))}
                    {listing && !listing.dir.length && !listing.file.length && (
                        <Typography color="text.secondary">
                            {folderOnly ? "No subfolders." : "No folders or matching files."}
                        </Typography>
                    )}
                </List>
            </DialogContent>
            <DialogActions>
                <Button disabled={busy} onClick={onClose}>
                    Cancel
                </Button>
                {canChoose && (
                    <Button
                        variant="contained"
                        disabled={
                            busy ||
                            !selectionReady ||
                            newFolder !== null ||
                            (purpose === "input" && listing?.file.length === 0)
                        }
                        onClick={() => choose()}
                    >
                        {purpose === "input"
                            ? `Add all files (${listing?.file.length ?? 0})`
                            : "Use this folder"}
                    </Button>
                )}
            </DialogActions>
        </Dialog>
    );
}
