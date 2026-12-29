import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite-plus";

export default defineConfig({
  // テストは Node 上で Worker のコードを直接呼ぶため、workerd は使わない
  plugins: process.env.VITEST ? [] : [cloudflare()],
  server: {
    port: 8787,
    strictPort: true,
    cors: false, // CORS は本番と同じく Worker 側で判定する
  },
  test: {
    environment: "node",
  },
});
