import { bindings, defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "energy-monitor-notebook",
    entrypoint: "index.js",
    compatibilityDate: "2026-03-17",
    env: {
      ASSETS: bindings.assets(),
    },
  },
});
