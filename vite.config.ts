import { reactRouter } from "@react-router/dev/vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import tsconfigPaths from "vite-tsconfig-paths";

export default defineConfig({
    plugins: [tailwindcss(), reactRouter(), tsconfigPaths()],
    server: {
        proxy: {
            "^/web(?:/|$)": "http://127.0.0.1:38888",
        },
        fs: {
            deny: [
                "**/.env",
                "**/.env.*",
                "**/*.{crt,pem}",
                "**/.git/**",
                "**/manager/data/**",
                "**/src/data/**",
                "**/svt-worker.{json,state,log,lock}",
                "**/.svt-worker-*",
            ],
        },
        watch: {
            ignored: [
                "**/node_modules/**",
                "**/.git/**",
                "**/dist/**",
                "**/build/**",
                "**/cache/**",
                "**/target/**",
                "**/.build/**",
                "**/manager/data/**",
            ],
        },
        port: 38889,
    },
});
