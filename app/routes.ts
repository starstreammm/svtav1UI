import { type RouteConfig, route, layout } from "@react-router/dev/routes";

export default [
    layout("routes/frame.tsx", [
        route("/dashboard?", "routes/dashboard.tsx"),
        route("/devices", "routes/devices.tsx"),
        route("/waiting", "routes/waiting/index.tsx"),
        route("/llm-waiting", "routes/waiting/llm_index.tsx"),
        route("/completed", "routes/completed/index.tsx"),
        route("/failed", "routes/failed/index.tsx"),
        route("/sys_settings", "routes/settings/sys_settings.tsx"),
        route("/tran_settings", "routes/settings/tran_settings.tsx"),
        route("/whisper_settings", "routes/settings/whisper_settings.tsx"),
        route("/llm_settings", "routes/settings/llm_settings.tsx"),
    ]),
] satisfies RouteConfig;
