# セットアップガイド

## 前提条件

- Node.js 22.19 以上（24 系は 24.11 以上）
- Vite+ (`vp`) インストール済み
- Cloudflare アカウント
- Nature Remo E2 Lite と Nature Remo アカウント
- LINE Notify トークン（通知用・**サービス終了済み**）

> **注意**: LINE Notify は 2025-03-31 でサービス終了しました。現状 `LINE_TOKEN` を設定しても通知は届きません（送信失敗はログに記録されるだけで、データ収集には影響しません）。通知が必要な場合は LINE Messaging API 等への移行が必要です。

---

## 1. 依存関係のインストール

```bash
vp install
```

## 2. Cloudflare リソースの作成

### D1 データベース

以下の `cf` コマンドは `apps/workers` で実行する。

```bash
cd apps/workers
vp exec cf auth login
vp exec cf d1 create --name energy-db
```

出力された `uuid` を `apps/workers/cloudflare.config.ts` に設定する:

```ts
DB: bindings.d1({ name: "energy-db", id: "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" }), // ← ここに設定
```

### D1 テーブル作成

```bash
vp exec cf d1 query <database_id> --sql "$(cat src/schema.sql)"
```

### R2 バケット

```bash
vp exec cf r2 buckets create --name energy-reports
```

## 3. Workers のデプロイ

Secrets は Worker がないと登録できないため、先にデプロイする。登録が済むまで、毎分の収集は失敗する。

```bash
vp run workers#deploy
```

設定は `apps/workers/cloudflare.config.ts` にある。書かれていない変数や secret も、デプロイで消えずに残る。

ダッシュボードで設定を変えた直後は、`cf deploy` が差分を示して確認を求める。GitHub Actions では `--force` を付けて続行し、コードと設定ファイルの内容を優先する。

## 4. Secrets の設定

```bash
# Nature Remo API トークン
# https://home.nature.global → アカウント → アクセストークン発行
vp exec cf workers secrets update NATURE_TOKEN --worker energy-monitor-workers --type secret_text

# LINE Notify トークン（サービス終了済み。設定しても通知は届かない）
vp exec cf workers secrets update LINE_TOKEN --worker energy-monitor-workers --type secret_text

# 書き込み系 API / 手動収集用の認証キー
vp exec cf workers secrets update API_KEY --worker energy-monitor-workers --type secret_text

cd ../..
```

## 5. Dashboard のビルドと Pages デプロイ

```bash
# 公開設定だけを .env.local に置く
cp apps/dashboard/.env.example apps/dashboard/.env.local

# marimo notebook 用ローカル設定
cp notebooks/.env.example notebooks/.env

# apps/dashboard/.env.local を編集
# VITE_WORKERS_API_URL=https://energy-monitor-workers.<account>.workers.dev

# notebooks/.env を編集
# MARIMO_WORKERS_API_URL=https://energy-monitor-workers.<account>.workers.dev
# MARIMO_API_KEY=<必要な場合だけ設定>

# ビルド
vp run dashboard#build

# Cloudflare Pages に手動デプロイ（初回。cf は Pages 非対応のため wrangler を使う）
vp exec wrangler pages deploy apps/dashboard/dist --project-name energy-monitor
```

以降は `main` ブランチへの push で GitHub Actions が自動デプロイする。

## 5.1 Notebook (marimo WASM) のデプロイ

`main` ブランチに次のファイル変更が入ると `Deploy Notebook` workflow が自動実行される。

- `notebooks/energy_analysis.py`
- `notebooks/detailed_energy_analysis.py`
- `notebooks/index.js`
- `notebooks/cloudflare.config.ts`
- `notebooks/vite.config.ts`
- `notebooks/package.json`

デプロイ後の公開 URL:

- `/` : Notebook Hub
- `/energy/` : `energy_analysis.py`
- `/detailed/` : `detailed_energy_analysis.py`

## 6. GitHub Secrets の設定

GitHub リポジトリの Settings → Secrets and variables → Actions に追加:

| シークレット名         | 値                                                   |
| ---------------------- | ---------------------------------------------------- |
| `CLOUDFLARE_API_TOKEN` | Cloudflare API トークン（Workers + Pages + R2 権限） |
| `CF_ACCOUNT_ID`        | Cloudflare アカウント ID                             |
| `WORKERS_API_URL`      | Workers の URL                                       |
| `R2_ENDPOINT`          | `https://<account_id>.r2.cloudflarestorage.com`      |
| `R2_ACCESS_KEY_ID`     | R2 API トークン（アクセスキー ID）                   |
| `R2_SECRET_ACCESS_KEY` | R2 API トークン（シークレットキー）                  |
| `R2_BUCKET`            | `energy-reports`                                     |
| `LINE_TOKEN`           | LINE Notify トークン（サービス終了済み）             |
| `API_KEY`              | 書き込み系 API / 手動収集用の認証キー                |

## 7. 動作確認

```bash
# Workers のログをリアルタイム確認（cf のログ表示には Workers Logs の有効化が必要）
vp exec wrangler tail energy-monitor-workers

# D1 にデータが入っているか確認（1 分後）
cd apps/workers
vp exec cf d1 query <database_id> \
  --sql "SELECT * FROM power_log ORDER BY ts DESC LIMIT 5"
```

---

## ローカル開発

```bash
# 秘匿情報は .dev.vars に保管
cp apps/workers/.dev.vars.example apps/workers/.dev.vars
cp notebooks/.env.example notebooks/.env

# Workers をローカルで起動（D1 もローカルエミュレート）
vp run workers#dev

# Dashboard の開発サーバー起動
vp dev apps/dashboard
```

`apps/workers/.dev.vars`:

```bash
NATURE_TOKEN=<Nature Remo アクセストークン>
LINE_TOKEN=<LINE Notify トークン>
API_KEY=<ローカル開発用 API キー>
```

`.env` には公開して問題ない値だけを置き、トークンや API キーは `.dev.vars`、Cloudflare Secrets、GitHub Secrets に保存する。

marimo notebook は `notebooks/.env` から `MARIMO_WORKERS_API_URL` と `MARIMO_API_KEY` を読み込む。

テスト:

```bash
vp run -r test
```
