import { loadEnv } from "vite";
import { defineConfig } from "vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import tsConfigPaths from "vite-tsconfig-paths";
import netlify from "@netlify/vite-plugin";
import { cloudflare } from "@cloudflare/vite-plugin";

// Server-only names. Vite does not copy unprefixed .env keys into process.env, and these
// must not be defined onto import.meta.env or they would ship to the browser.
const mode = process.env["NODE_ENV"] === "production" ? "production" : "development";
const radioEnv = loadEnv(mode, process.cwd(), ["LIVEKIT_", "RADIO_", "BACKUP_", "ZELLO_"]);
for (const [key, value] of Object.entries(radioEnv)) {
  if (process.env[key] === undefined) process.env[key] = value;
}

const cloudflareHost = process.env["RADIO_HOST"] === "cloudflare";

// The rescue phones run Chrome 83 (see public/chrome80.js). Lower browser syntax such as
// `??=` and private class methods so the client bundle still parses there; without this
// the whole console fails to load (no RX, no PTT) on those phones.
const legacyBrowserTargets = ["chrome80", "safari13", "firefox78", "edge88"];

export default defineConfig({
  build: { target: legacyBrowserTargets },
  plugins: [
    ...(cloudflareHost ? [cloudflare({ viteEnvironment: { name: "ssr" } })] : []),
    tanstackStart({ server: { entry: "server" } }),
    ...(cloudflareHost ? [] : [netlify({ build: { enabled: true } })]),
    viteReact(),
    tailwindcss(),
    tsConfigPaths(),
  ],
});
