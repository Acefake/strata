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
      name: "operations-data",
      resolveId(id) {
        if (id === "virtual:operations-data") return "\0" + id;
      },
      load(id) {
        if (id !== "\0virtual:operations-data") return;
        // Only the shared CommonJS data helpers need conversion to ESM.
        const build = buildSync({
          stdin: {
            resolveDir: resolve("src-tauri/operations/studio"),
            contents: `
              export { metrics, trend, totals } from "./core.cjs";
              export { dailyChanges, source } from "./daily.cjs";
              export { isExternalReport, sampleReport } from "./author-report.cjs";
            `,
          },
          bundle: true,
          write: false,
          metafile: true,
          format: "esm",
          packages: "external",
          target: "es2022",
        });
        for (const file of Object.keys(build.metafile.inputs))
          if (file !== "<stdin>") this.addWatchFile(resolve(file));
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
