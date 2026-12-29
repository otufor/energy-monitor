<!--VITE PLUS START-->

# Using Vite+, the Unified Toolchain for the Web

This project is using Vite+, a unified toolchain built on top of Vite, Rolldown, Vitest, tsdown, Oxlint, Oxfmt, and Vite Task. Vite+ wraps runtime management, package management, and frontend tooling in a single global CLI called `vp`. Vite+ is distinct from Vite, and it invokes Vite through `vp dev` and `vp build`. Run `vp help` to print a list of commands and `vp <command> --help` for information about a specific command.

Docs are local at `node_modules/vite-plus/docs` or online at https://viteplus.dev/guide/.

## Built-in Commands vs Scripts

`vp <name>` runs a built-in command. `vp run <name>` runs a `package.json` script or a `vite.config.ts` task. Scripts cannot overwrite built-ins, so `vp dev` and `vp run dev` may do different things. Check `package.json` and `vite.config.ts` first, and run `vp run <name>` when the project defines a script or task with that name.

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

- Workers（`apps/workers` と `notebooks`）は `cf` を使う。設定は各フォルダの `cloudflare.config.ts`。
- Dashboard の Pages デプロイだけは `wrangler` を使う。`cf pages deploy` は `--dry-run` が通っても本番では必ず失敗する。
- `apps/workers/cloudflare.config.ts` の `unsafe.metadata.keep_bindings` を消すと、ダッシュボードで設定した変数がデプロイで消える。
- secret を追加するときは、`cloudflare.config.ts` の development 用の宣言にも加える。宣言がないと `cf dev` は `.dev.vars` から読まない。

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
