import { resolve } from "node:path";
import { defineConfig, externalizeDepsPlugin } from "electron-vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  main: {
    // Workspace packages ship TypeScript source; Node cannot import them at
    // runtime, so they are bundled while real npm deps stay external.
    plugins: [externalizeDepsPlugin({ exclude: ["@orbit/backend", "@orbit/ui"] })],
    resolve: { alias: { "@shared": resolve("src/shared") } },
  },
  preload: {
    // Sandboxed preloads (PRD §6.2) run as plain CJS with no module access
    // beyond `electron`, so nothing may be externalized: bundle everything.
    build: { rollupOptions: { output: { format: "cjs", entryFileNames: "[name].cjs" } } },
    resolve: { alias: { "@shared": resolve("src/shared") } },
  },
  renderer: {
    plugins: [react(), tailwindcss()],
    build: {
      rollupOptions: {
        input: {
          index: resolve("src/renderer/index.html"),
          overlay: resolve("src/renderer/overlay.html"),
          quickask: resolve("src/renderer/quickask.html"),
          dictation: resolve("src/renderer/dictation.html"),
        },
      },
    },
    resolve: { alias: { "@shared": resolve("src/shared") } },
  },
});
