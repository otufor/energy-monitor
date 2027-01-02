import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite-plus";

export default defineConfig({
  plugins: process.env.VITEST ? [] : [cloudflare()],
  server: { host: "127.0.0.1", port: 8788, strictPort: true, cors: false },
  test: { environment: "node" },
});
