import {
    Button,
    FormHelperText,
    MenuItem,
    Select,
    Stack,
    Switch,
    TextField,
    Typography,
} from "@mui/material";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import PrefixRules from "~/components/prefix_rules";
import { managerLogLevels, type SystemSettings } from "~/models/settings";
import { api } from "~/hooks/api";
import { pushError } from "~/components/error_popout";
import { UI_VERSION } from "~/models/const";
import { SettingItemFrame, SettingSection, SettingsStatus, SettingTitleFrame } from "~/components/settings/frame";
import { islandGap } from "~/theme";
import { OutputPolicy, RetrySetting } from "~/components/settings/transcode";
import { useSettings } from "~/hooks/settings";
import useLocalStorage from "~/hooks/storage";
import { defaultSystemConfig, defaultTaskConfig } from "./default";

export default function SystemSettingPage() {
    const { config, update, isError } = useSettings("transcode");
    const system = useSettings("system");
    const [scrollTop, setScrollTop] = useLocalStorage("scrollTop", true);
    const [hours, setHours] = useState<string | null>(null);
    const [prefixes, setPrefixes] = useState<Pick<SystemSettings, "prefix_mode" | "hidden_prefixes"> | null>(
        null,
    );
    const version = useQuery({
        queryKey: ["settings/version"],
        queryFn: () => api.get("settings/version").json<string>(),
        retry: false,
    });
    const client = useQueryClient();
    const recheck = useMutation({
        mutationFn: () => api.post("health/recheck"),
        onSuccess: () => client.invalidateQueries({ queryKey: ["health"] }),
        onError: error => pushError(error, "Recheck functions"),
    });

    const settings = system.config;
    if (!config || !settings) {
        return <SettingsStatus name="System" isError={isError || system.isError} />;
    }

    const draft = prefixes ?? settings;
    const expiry = Number(hours ?? settings.expiry_hours);
    const validExpiry = Number.isInteger(expiry) && expiry >= 1 && expiry <= 8760;
    return (
        <Stack sx={{ gap: islandGap }}>
            <SettingTitleFrame
                title="System"
                reset={() => {
                    setHours(null);
                    setPrefixes(null);
                    setScrollTop(true);
                    system.update({ ...settings, ...defaultSystemConfig });
                    update({ ...config, ...defaultTaskConfig });
                }}
            />
            <SettingSection>
                <SettingItemFrame title="Function availability">
                    <Button variant="outlined" loading={recheck.isPending} onClick={() => recheck.mutate()}>
                        Recheck functions
                    </Button>
                </SettingItemFrame>
                <SettingItemFrame
                    title="Manager log level"
                    desc="Applies immediately to daily log files and Docker output. DEBUG includes step-by-step task progress."
                >
                    <Select
                        size="small"
                        sx={{ minWidth: 140 }}
                        inputProps={{ "aria-label": "Manager log level" }}
                        value={settings.log_level}
                        onChange={(event) =>
                            system.update({
                                ...settings,
                                log_level: event.target.value as SystemSettings["log_level"],
                            })
                        }
                    >
                        {managerLogLevels.map((level) => (
                            <MenuItem key={level} value={level}>
                                {level}
                            </MenuItem>
                        ))}
                    </Select>
                </SettingItemFrame>
                <SettingItemFrame
                    title="Certificate inactivity limit (hours)"
                    desc="Applies to all workers. Each successful contact resets the timer. Expired workers need confirmation to reconnect."
                >
                    <TextField
                        type="number"
                        size="small"
                        value={hours ?? settings.expiry_hours}
                        onChange={(event) => setHours(event.target.value)}
                        onBlur={() => {
                            if (!validExpiry) return;
                            if (expiry !== settings.expiry_hours)
                                system.update({ ...settings, expiry_hours: expiry });
                            setHours(null);
                        }}
                        slotProps={{
                            htmlInput: {
                                "aria-label": "Certificate inactivity limit (hours)",
                                min: 1,
                                max: 8760,
                                step: 1,
                            },
                        }}
                        error={!validExpiry}
                        helperText={!validExpiry && "Enter a whole number from 1 to 8,760."}
                    />
                </SettingItemFrame>
                <OutputPolicy settings={config} onChange={update} />
                <RetrySetting settings={config} onChange={update} />
                <SettingItemFrame title="Scroll to top">
                    <Switch
                        checked={scrollTop}
                        onChange={(_, checked) => setScrollTop(checked)}
                        slotProps={{
                            input: { "aria-label": "Scroll to top", "aria-describedby": "scroll-top-help" },
                        }}
                    />
                </SettingItemFrame>
                <FormHelperText id="scroll-top-help">
                    Scroll to the top of Waiting or Translations when you move a task into first place.
                </FormHelperText>
                <SettingItemFrame title="API Version">
                    <Typography variant="body1">
                        {version.isError ? "Unavailable" : version.data ?? "Loading…"}
                    </Typography>
                </SettingItemFrame>
                <SettingItemFrame title="WebUI Version">
                    <Typography variant="body1">
                        {UI_VERSION}
                    </Typography>
                </SettingItemFrame>
            </SettingSection>
            <SettingSection title="Hide folder prefixes">
                <Stack spacing={2} sx={{ mt: 1 }}>
                    <Typography variant="body2" color="text.secondary">
                        Shorten paths in task lists only. Use a literal prefix or a Python regular expression.
                        Details and workers still use the full paths.
                    </Typography>
                    <PrefixRules
                        mode={draft.prefix_mode}
                        rules={draft.hidden_prefixes}
                        empty={{ mode: "normal", find: "" }}
                        onMode={(prefix_mode) =>
                            setPrefixes({ prefix_mode, hidden_prefixes: draft.hidden_prefixes })
                        }
                        onRules={(hidden_prefixes) =>
                            setPrefixes({ prefix_mode: draft.prefix_mode, hidden_prefixes })
                        }
                    />
                    <Stack direction="row" spacing={1} sx={{ justifyContent: "flex-end" }}>
                        <Button disabled={!prefixes} onClick={() => setPrefixes(null)}>
                            Cancel
                        </Button>
                        <Button
                            variant="contained"
                            disabled={!prefixes || draft.hidden_prefixes.some((rule) => !rule.find)}
                            onClick={() =>
                                system.update(
                                    { ...settings, ...prefixes },
                                    {
                                        onSuccess: () =>
                                            setPrefixes((current) => (current === prefixes ? null : current)),
                                    },
                                )
                            }
                        >
                            Save prefixes
                        </Button>
                    </Stack>
                </Stack>
            </SettingSection>
        </Stack>
    );
}
