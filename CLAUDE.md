<!--VITE PLUS START-->

# Using Vite+, the Unified Toolchain for the Web

This project is using Vite+, a unified toolchain built on top of Vite, Rolldown, Vitest, tsdown, Oxlint, Oxfmt, and Vite Task. Vite+ wraps runtime management, package management, and frontend tooling in a single global CLI called `vp`. Vite+ is distinct from Vite, and it invokes Vite through `vp dev` and `vp build`. Run `vp help` to print a list of commands and `vp <command> --help` for information about a specific command.

Docs are local at `node_modules/vite-plus/docs` or online at https://viteplus.dev/guide/.

## Built-in Commands vs Scripts

`vp <name>` runs a built-in command. `vp run <name>` runs a `package.json` script or a `vite.config.ts` task. Scripts cannot overwrite built-ins, so `vp dev` and `vp run dev` may do different things. Check `package.json` and `vite.config.ts` first, and run `vp run <name>` when the project defines a script or task with that name.

## Imports

Import `defineConfig` from `vite-plus` in `vite.config.ts`. Import test APIs (`describe`, `it`/`test`, `expect`, `vi`, hooks) from `vite-plus/test`, not from `vitest` or `@jest/globals`. A single `vite-plus` install provides them; `vp test` resolves its bundled Vitest 5 even if `vitest` is not in `package.json`, so run `tsc` and `vp lint` to catch leftover `vitest` imports that npm hoisting masks.

- Keep test configuration in the `test` block of `vite.config.ts` and remove `vitest.config.*` — Vitest loads `vitest.config.*` before `vite.config.ts` and ignores `test` settings in `vite.config.ts` while it exists.
- Custom matchers (`expect.extend`): declare methods directly on `interface Matchers<R extends void | Promise<void> = void | Promise<void>, T = unknown>` inside `declare module 'vite-plus/test'` with `import 'vite-plus/test'`. Keeping `declare module 'vitest'` requires a direct `vitest` dependency pinned to Vite+'s exact bundled version. Return `R` for synchronous matchers and `Promise<void>` for asynchronous matchers. Avoid legacy `Assertion<T>` declarations that return the received type, `unknown` or `any`. Keep generic defaults identical or `tsc` reports `TS2428`.
- Register jest-dom matchers with `import '@testing-library/jest-dom/vitest'` in a file listed in `test.setupFiles` or in each test file that uses them. The root entry targets Jest. For type checking, include the TypeScript setup file in `tsconfig.json` or add `@testing-library/jest-dom/vitest` to `compilerOptions.types`. The `types` entry loads declarations only. With jest-dom `<8` or `TS2428`/`TS2320` in `node_modules` `.d.ts` files, set `skipLibCheck: true` and verify matcher types in `.ts` files with `@ts-expect-error` probes. For global test types without a direct `vitest` dependency, use `"vite-plus/test/globals"` in `tsconfig.json` `types` instead of `"vitest/globals"`.
- Migrating from Jest? Follow `node_modules/vite-plus/docs/guide/migrate-jest.md`: `vp migrate` does not convert Jest tests or config. Move `jest.config.*` into `test` in `vite.config.ts` (merge `setupFiles` + `setupFilesAfterEnv` into `test.setupFiles`), convert `jest.*` to `vi` from `vite-plus/test`, rewrite `moduleNameMapper` aliases/extension regexes (anchor with `^.*` and absolute paths), remove `'jest'` from `tsconfig` `types`, and uninstall `jest`, `ts-jest`/`babel-jest`, `@types/jest`, and `jest-environment-*`.

## Running Scripts

Run TypeScript and JavaScript files with `vpx <file>`, for example `vpx ./scripts/seed.ts --dry-run`. It handles enums, decorators, JSX, and tsconfig `paths`, so do not add `tsx` or `ts-node` to run scripts. `vpx --watch <file>` reruns the file when a file it uses changes, in place of `tsx watch`. `vp node <file>` runs plain Node.js.

## Tool Versions

Run `vp toolchain` to show versions and relationships in the active Vite+
release. Add a tool name to select part of the graph. For example, run
`vp toolchain vite`. Use `--global` to ignore the local `vite-plus` package. Use
`vp why <package>` to show the package-manager dependency graph.

## Review Checklist

- [ ] Run `vp install` after pulling remote changes and before getting started.
- [ ] Run `vp check` and `vp test` to format, lint, type check and test changes.
- [ ] Check if there are `vite.config.ts` tasks or `package.json` scripts necessary for validation, run via `vp run <script>`.
- [ ] If setup, runtime, or package-manager behavior looks wrong, run `vp env doctor` and include its output when asking for help.

<!--VITE PLUS END-->

## Project-Specific Notes

### 開発サーバー起動

```bash
# Workers API + 毎分 Cron 自動収集（推奨）
vp run workers#dev:all

# Dashboard
vp run dashboard#dev
```

`dev:all` は `cf dev` と `scripts/trigger-cron.mjs` を並列で起動する。
Ctrl+C で両方終了する。

### Cloudflare CLI

- Workers（`apps/workers`、`apps/mcp`、`notebooks`）は `cf` を使う。設定は各フォルダの `cloudflare.config.ts`。
- Dashboard の Pages デプロイだけは `wrangler` を使う。`cf pages deploy` は `--dry-run` が通っても本番では必ず失敗する。
- `apps/workers/cloudflare.config.ts` の `unsafe.metadata.keep_bindings` を消すと、ダッシュボードで設定した変数がデプロイで消える。
- secret を追加するときは、`cloudflare.config.ts` の development 用の宣言にも加える。宣言がないと `cf dev` は `.dev.vars` から読まない。

### MCP Worker

`apps/mcp` は D1 の `power_log` を読み取り、Meta Muse に `get_overview` で電力と使用量の集計を返す。
開発用の `API_KEY` を `apps/mcp/.dev.vars` に設定し、`vp run mcp#dev` で `http://127.0.0.1:8788/mcp` を起動する。
初回デプロイ後、Cloudflare ダッシュボードで `energy-monitor-mcp` を開き、Variables and Secrets に `API_KEY` を Secret として登録する。Muse からは同じキーを Bearer または `X-Api-Key` ヘッダーで送る。

### タイムスタンプの扱い

- D1 の `power_log.ts` は **UTC** で保存される（`datetime('now')` = UTC）
- JST の当日と前日は `@energy-monitor/types` の `todayJstDateString` と `previousJstDate` で求める。
- JST の日付検索には `jstDayUtcBounds` で UTC の境界を求め、`ts >= ? AND ts < ?` で比較する。`ts` 列を関数で加工するとインデックスが効かず全件スキャンになる。
- フロントエンドは `new Date(ts.replace(' ', 'T') + 'Z')` でUTCとして解釈し、ブラウザのローカル時刻（JST）で表示する

### 環境変数の省略

- `LINE_TOKEN` が空の場合、アラート通知はスキップされる（エラーにならない）
- `NATURE_TOKEN` は必須（未設定だと収集が失敗する）

### Dev 専用エンドポイント

| パス               | 用途                                                               |
| ------------------ | ------------------------------------------------------------------ |
| `GET /dev/collect` | Nature Remo からデータを即時収集してDBに挿入（本番には存在しない） |
