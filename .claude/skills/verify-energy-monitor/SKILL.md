---
name: verify-energy-monitor
description: energy-monitor のダッシュボード（React）と Workers API（収集・サマリー・CSV 退避）を、隔離したローカル環境で起動し、利用者と同じ操作で動かして証拠を残す。apps/dashboard・apps/workers・packages/types を変更したあとの動作確認、UI やグラフの不具合の再現、「実際に動くか確かめて」と言われたときに使う。
---

# energy-monitor の動作検証

主な対象は Web ダッシュボード。Workers API と cron も同じ環境で検証する。`notebooks/`（marimo）と本番環境は対象外。

以下、リポジトリのルートで実行する。

```bash
V=.claude/skills/verify-energy-monitor/scripts/verify.mjs
```

**`vp run dashboard#dev` や `vp run workers#dev:all` を検証に使わない。** `apps/dashboard/.env.local` は本番 API を、`apps/workers/.dev.vars` は本物の Nature Remo トークンを指していることがある。`$V up` はどちらも使わない。

## Launch

```bash
$V up          # 約 10 秒。run ID・URL・証拠の保存先を表示したら操作できる
```

空の D1 にスキーマと 29 日ぶんの計測値を入れ、Worker、ダッシュボード、外部 API のスタブ、ブラウザを起動する。成功表示は、下の Doctor の全項目が通ったあとに出る。失敗時は起動したものを片付けて終了コード 1 で終わる。ログは証拠フォルダに残る。

- 必要なもの: `vp install` 済みの checkout、Node.js 22.19 以上、`playwright-cli`、Chrome。
- ポートと DB は run ごとに別。複数の run を同時に動かせる。その場合は全コマンドに `--run <id>` を付けるか、`VERIFY_RUN=<id>` を設定する。
- 自分が起動していない run を操作・停止しない。
- Worker は `cf dev` で動く。バインディング、cron、互換日付は本物の `apps/workers/cloudflare.config.ts` から読み、変数と secret だけを検証用の値に差し替える。設定に項目を足したら `up` が通ることも確かめる。

## Doctor

```bash
$V doctor      # 読み取りのみ。1 つでも ok: false なら終了コード 1
```

プロセスの生存、ポートの持ち主、計測値の有無、ダッシュボードの接続先、起動時からの commit の変化を調べる。様子がおかしければ最初に実行する。`ok: false` の run は `down` して起動し直す。

## Drive

[features/README.md](features/README.md) から該当する機能のファイルを開き、その手順どおりに操作する。

| コマンド | 内容 |
| --- | --- |
| `$V click <ボタン名>` | 画面のボタンを押し、押したあとの表示を返す。例: `$V click 1週間` |
| `$V state` | 見出し、カード、選択中の期間、無効なボタン、メッセージ、閾値を画面から読む |
| `$V capture <名前>` | 表示内容の JSON、ARIA スナップショット、スクリーンショットを保存する |
| `$V browser <引数…>` | この run のブラウザで `playwright-cli` を実行する。ドラッグ等は `run-code` を使う |
| `$V api <METHOD> <path> [JSON] [--no-key]` | API を呼ぶ。`--no-key` で API キーを外す |
| `$V meter watts=3456` | スマートメーターのスタブ値を変える（`watts` / `ampere_x10` / `cum_raw`） |
| `$V cron "<cron 式>"` | Worker の `scheduled()` を実行する |
| `$V db "<SELECT …>"` | ローカル D1 を読み取り専用で直接読む |
| `$V r2 <key>` | ローカル R2 のオブジェクトを証拠フォルダへ取り出す |
| `$V outbound` | Worker が Nature Remo と LINE へ送ろうとした内容を表示する |

ソースを編集すると、起動中の Worker とダッシュボードに反映される。

## Evidence

保存先は `.verify.local/<run ID>/evidence/`（git 管理外）。`click` / `api` / `cron` / `db` / `browser` は `commands.jsonl` に、外部送信は `outbound.jsonl` に自動で記録される。

- 操作の前後をそれぞれ `capture` する。最後の画面だけでは証拠にならない。スクリーンショットは開いて目で確かめる。
- 表示された数値は、`db` で計算した値と照合する。
- 書き込みは別の経路で読み直す。D1 は `db`、R2 は `r2`、通知は `outbound` を使う。
- 画面の機能は画面を操作して確かめる。API の応答で代用しない。
- スタブは Nature Remo と LINE だけ。それ以外の宛先への送信は Worker 側でエラーになる。実機との接続と本番 cron の発火は、この検証では確かめられない。
- 試せなかった入口は、実行したコマンドと足りなかった条件を報告する。

## Cleanup

```bash
$V down        # 自分が起動したプロセスとブラウザを止め、DB と作業状態を消す
```

証拠フォルダは残る。検証に失敗したときも必ず実行する。`pkill` などプロセス名での停止はしない。
