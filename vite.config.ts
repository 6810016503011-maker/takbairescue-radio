import { loadEnv } from "vite";
import { defineConfig } from "vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import tsConfigPaths from "vite-tsconfig-paths";
import netlify from "@netlify/vite-plugin";

// Server-only names. Vite does not copy unprefixed .env keys into process.env, and these
// must not be defined onto import.meta.env or they would ship to the browser.
const mode = process.env["NODE_ENV"] === "production" ? "production" : "development";
const radioEnv = loadEnv(mode, process.cwd(), ["LIVEKIT_", "RADIO_", "BACKUP_", "ZELLO_"]);
for (const [key, value] of Object.entries(radioEnv)) {
  if (process.env[key] === undefined) process.env[key] = value;
}

export default defineConfig({
  plugins: [
    tanstackStart({ server: { entry: "server" } }),
    netlify({ build: { enabled: true } }),
    viteReact(),
    tailwindcss(),
    tsConfigPaths(),
  ],
});
