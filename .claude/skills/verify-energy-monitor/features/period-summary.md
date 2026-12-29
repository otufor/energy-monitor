# 期間サマリー

期間を選ぶと、直近のその期間について消費電力量・ピーク電力・平均電力・電気代概算のカードとグラフが揃って切り替わる。

## Sub-features

- `period-default` 初期表示は直近1時間。
- `period-switch` 8 つの期間ボタンで見出し、カード、グラフが同じ期間になる。
- `period-peak` 長い期間でも、1 分だけの高負荷がピークとして残る。
- `period-wrap` 積算カウンタの一周をまたいでも、消費電力量が負や過大にならない。
- `period-api` 同じ期間のサマリー API が同じ値を返す。

## How to get to it (user POV)

- ダッシュボードを開く（直近1時間）。
- グラフ上の `30分` `1時間` `3時間` `6時間` `12時間` `24時間` `1週間` `1ヶ月` を押す。
- `GET /api/summary/recent?minutes=<分>` を呼ぶ。

## Driving it with verify.mjs

Preconditions: 起動直後で、`$V doctor` が通っていること。

- **初期表示。** `$V capture period-default`。見出しは `瞬時電力（直近1時間）`、`period` は `1時間`、ピークは `3600 W`、`chartDrawn` は `true`。
- **24時間。** `$V click 24時間`。見出しが `直近24時間`、ピークが `3600 W` になる。
- **平均の照合。** `$V db "SELECT ROUND(AVG(watts),1) avg, MAX(watts) peak FROM power_log WHERE ts >= datetime('now','-1440 minutes')"`。24時間のカードの平均・ピークと一致する。
- **1週間。** `$V click 1週間`。ピークが `4200 W` になる。
- **1ヶ月。** `$V click 1ヶ月`。ピークが `4800 W`、消費電力量は約 394 kWh、電気代概算は kWh × 30 円になる。
- **API。** `$V api GET "/api/summary/recent?minutes=43200"`。`peak_watts` は 4800。`total_kwh` と `cost_yen` は 1ヶ月のカードと一致する。
- **Proof。** `$V capture period-month`。スクリーンショットで `1ヶ月` が赤く選択され、スパイクが 3 本見える。

## Gotchas

- 照合中に分が変わると平均がわずかにずれる。続けて実行し、ずれたらもう一度比べる。
- 1週間と1ヶ月はまとめた点から計算するため、生データの `AVG` と小数点以下がずれることがある。ピークはずれない。
- 1ヶ月の kWh は起動した時刻で少し変わる。固定値ではなく API と照合する。
