import { resolve } from "node:path";
import { buildSync } from "esbuild";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { uiIcons } from "./scripts/ui-icons";
import { defineConfig } from "vite";

const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    {
      name: "strata-operations",
      resolveId(id) {
        if (id === "virtual:operations-studio") return "\0" + id;
      },
      load(id) {
        if (id !== "\0virtual:operations-studio") return;
        // Share React with the shell while bundling the Node worker's CommonJS data helpers.
        const build = buildSync({
          entryPoints: ["operations-ui/studio.tsx"],
          jsx: "automatic",
          bundle: true,
          write: false,
          metafile: true,
          format: "esm",
          packages: "external",
          target: "es2022",
        });
        for (const file of Object.keys(build.metafile.inputs))
          this.addWatchFile(resolve(file));
        return build.outputFiles[0].text;
      },
    },
  ],
  define: { __UI_ICONS__: JSON.stringify(uiIcons) },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
});
