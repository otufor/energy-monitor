import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite-plus";

export default defineConfig({
  // marimo が書き出した WASM notebook をそのまま静的アセットとして配信する
  publicDir: "wasm",
  plugins: [cloudflare()],
});
