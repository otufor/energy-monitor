# 日次サマリーと CSV 退避

JST の 1 日ぶんの計測値を集計して返し、同じ 1 日ぶんを CSV として R2 の `daily/<日付>.csv` に保存する。日次レポートと notebook がこれを使う。

## Sub-features

- `day-summary` JST の暦日でサマリーを返す。
- `export-manual` 認証付き API で指定日の CSV を保存する。
- `export-cron` JST 0:30 の cron で前日ぶんを保存する。
- `export-errors` 認証なし、日付の形式違い、データのない日をそれぞれ区別する。

## How to get to it (user POV)

- `GET /api/summary/<yyyy-MM-dd>` を呼ぶ。
- `X-Api-Key` を付けて `POST /api/export/daily` に `{"date":"<yyyy-MM-dd>"}` を送る。
- cron（`30 15 * * *` UTC）。利用者の操作は不要。

## Driving it with verify.mjs

Preconditions: JST の日付を用意する。

```bash
Y=$(TZ=Asia/Tokyo date -d yesterday +%F); D2=$(TZ=Asia/Tokyo date -d '2 days ago' +%F)
```

- **日次サマリー。** `$V api GET /api/summary/$Y`。200 が返り、`date` は `$Y`、`cost_yen` は `total_kwh` × 30 を四捨五入した値。
- **手動の保存。** `$V api POST /api/export/daily "{\"date\":\"$D2\"}"`。`{"ok": true, "rows": 1440}` が返る。
- **保存内容。** `$V r2 daily/$D2.csv`。`dataRows` は 1440。先頭の `ts` は前日の `15:00:00`、末尾は `$D2` の `14:59:00`（UTC 表記の JST 1 日）。
- **cron の保存。** `$V cron "30 15 * * *"` のあと `$V r2 daily/$Y.csv`。`dataRows` は 1440。
- **エラー。** `$V api POST /api/export/daily "{\"date\":\"$Y\"}" --no-key` は 401、`$V api POST /api/export/daily '{"date":"2026/01/01"}'` は 400、`$V api GET /api/summary/2020-01-01` は 404。
- **Proof。** `commands.jsonl` と、証拠フォルダの `r2-daily-<日付>.csv`。

## Gotchas

- cron は `$V cron` を実行した時点の JST で前日を決める。JST 0 時をまたいだら `Y` を計算し直す。
- 手動と cron で同じ日付を使うと、どちらが保存したか区別できない。上のとおり別の日を使う。
- `date -d` は GNU date の書式。macOS では `date -v-1d +%F` を使う。
