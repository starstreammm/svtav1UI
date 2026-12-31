import { MenuItem, Select, Typography } from "@mui/material";
import type { LLMWorker, MediaWorker } from "~/hooks/health";
import { SettingItemFrame } from "~/components/settings/frame";

type WorkerSelectorProps =
    | {
          kind: MediaWorker["kinds"][number];
          workers?: MediaWorker[];
          value: string | null;
          onChange: (id: string | null) => void;
      }
    | {
          kind: "llm";
          inline?: boolean;
          title: string;
          desc?: string;
          workers: LLMWorker[];
          worker?: LLMWorker;
          disabled?: boolean;
          onChange: (id: string) => void;
      };

export default function WorkerSelector(props: WorkerSelectorProps) {
    const llm = props.kind === "llm";
    const inline = llm && props.inline;
    const title = llm ? props.title : props.kind === "whisper" ? "Whisper worker" : "Transcode worker";
    const desc = llm ? props.desc : "Automatic lets any eligible worker take this stage.";
    const workers = llm
        ? props.workers
        : (props.workers?.filter((worker) => worker.kinds.includes(props.kind)) ?? []);
    const selected = llm ? props.worker : workers.find((worker) => worker.id === props.value);
    const value = llm ? selected?.id : props.value;

    return (
        <>
            <SettingItemFrame title={title} desc={desc} layout={inline ? "inline" : "row"}>
                <Select
                    inputProps={{ "aria-label": title }}
                    value={value ?? ""}
                    displayEmpty
                    disabled={llm && (props.disabled || !workers.length)}
                    renderValue={
                        llm && !selected
                            ? () => (workers.length ? "Choose a worker" : "No workers")
                            : undefined
                    }
                    onChange={({ target }) =>
                        llm ? props.onChange(target.value) : props.onChange(target.value || null)
                    }
                    sx={inline ? { minWidth: 0, flex: 1 } : { minWidth: 188, maxWidth: "100%" }}
                >
                    {!llm && <MenuItem value="">Automatic</MenuItem>}
                    {value && !selected && (
                        <MenuItem value={value} disabled>
                            Unavailable worker
                        </MenuItem>
                    )}
                    {workers.map((worker) => (
                        <MenuItem key={worker.id} value={worker.id}>
                            {worker.name}
                            {"model" in worker && ` · ${worker.virtual ? "API" : "Local"} · ${worker.model}`}
                            {!worker.online ? " (offline)" : worker.paused ? " (paused)" : ""}
                        </MenuItem>
                    ))}
                </Select>
            </SettingItemFrame>
            {selected && (!selected.online || selected.paused) && (
                <Typography variant="body2" color="text.secondary">
                    Tasks will wait until this worker is online and resumed.
                </Typography>
            )}
        </>
    );
}
