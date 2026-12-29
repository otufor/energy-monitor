# 計測値の収集

スマートメーターの値が毎分記録され、ダッシュボードの `自動更新` を有効にすると新しい値が画面に出る。閾値を超えると通知を送る。

## Sub-features

- `collect-cron` 毎分の cron で 1 行記録する。
- `collect-manual` 認証付きの `/dev/collect` で即時に記録する。
- `collect-refresh` `自動更新` で画面が 60 秒ごとに更新される。
- `collect-alert` 3000 W 超で通知し、それ以下では通知しない。
- `collect-counter` 積算カウンタの一周と異常な減少を区別して通知する。

## How to get to it (user POV)

- `自動更新` のチェックボックスを有効にして待つ。
- `X-Api-Key` を付けて `GET /dev/collect` を呼ぶ。
- cron（`* * * * *`）。利用者の操作は不要。

## Driving it with verify.mjs

Preconditions: `$V browser reload` で直近1時間のライブ表示にしておく。

- **自動更新を有効にする。** `$V browser run-code "async page => { await page.getByRole('checkbox', { name: '自動更新' }).check(); }"`。`$V state` の `autoRefresh` が `true`。
- **通常の収集。** `$V meter watts=777` のあと `$V cron "* * * * *"`。`$V db "SELECT ts, watts, cum_raw, cum_kwh FROM power_log ORDER BY id DESC LIMIT 1"` が 777 W の新しい行を返す。`$V outbound` に LINE 宛の行はない。
- **高負荷。** `$V meter watts=5000` のあと `$V api GET /dev/collect`。`{"ok": true}` が返り、`$V outbound` に `現在: 5000 W (閾値: 3000 W)` が 1 件増える。
- **画面への反映。** 再読み込みせずに待つ。`$V browser run-code "async page => { await page.getByText('5000 W', { exact: true }).waitFor({ timeout: 75000 }); }"` が成功し、`$V state` のピークが `5000 W`。
- **異常な減少。** `$V meter watts=777 cum_raw=10` のあと `$V api GET /dev/collect`。`$V outbound` に `積算電力量が減少しました` が出て、行も記録される。
- **カウンタの一周。** `$V meter cum_raw=999990` で収集し、続けて `$V meter cum_raw=5` で収集する。`積算電力量カウンターが一周しました` が出る。
- **認証。** `$V api GET /dev/collect --no-key`。401 が返り、行は増えない。
- **Proof。** `$V capture collect-before` と `$V capture collect-after`、および `outbound.jsonl`。

## Gotchas

- ローカルでは cron は自動で発火しない。`$V cron` で実行する。
- 24時間以上の期間では自動更新の間隔が 5 分になる。確認は 1時間の表示で行う。
- `$V cron` の成功は、Worker が呼び出しを受けた印にすぎない。cron 式を間違えても成功する。記録されたかは `db` で確かめる。
- `cum_raw` を変えると期間サマリーの kWh も変わる。この機能は最後に試すか、別の run を使う。
