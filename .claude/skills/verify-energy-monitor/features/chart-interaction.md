# グラフの直接操作

グラフ上のホイールで拡大・縮小、ドラッグで横移動でき、操作が止まるとその範囲のデータを読み直す。閾値の線は上下にドラッグできる。

## Sub-features

- `zoom-wheel` ホイールで表示範囲が変わり、止まると任意範囲として確定する。
- `pan-drag` 左右のドラッグで範囲が移り、離すと任意範囲として確定する。
- `range-reset` `範囲リセット` で元の期間へ戻る。
- `threshold-drag` 閾値の線を動かすと W の表示が変わる。

## How to get to it (user POV)

- グラフの上でマウスホイールを回す。
- グラフの、閾値の線以外の場所を左右にドラッグする。
- オレンジの破線を上下にドラッグする。
- `範囲リセット` を押す。

## Driving it with verify.mjs

Preconditions: `$V browser reload` のあと `$V click 24時間`。見出しは `直近24時間`。操作ごとに `$V state` で結果を読む。

- **拡大。** 次を実行する。見出しが `瞬時電力（任意: … 〜 …）` で約 19 時間幅になり、`period` は `null`、カードもその範囲の値になる。

  ```bash
  $V browser run-code "async page => { await page.locator('.recharts-wrapper').hover(); await page.mouse.wheel(0, -300); await page.waitForTimeout(1000); }"
  ```

- **リセット。** `$V click 範囲リセット`。見出しが `直近24時間` に戻り、`disabled` に `範囲リセット` が入る。
- **横移動。** 次を実行する。見出しが `任意:` になり、範囲が過去へずれる。

  ```bash
  $V browser run-code "async page => { const b = await page.locator('.recharts-wrapper').boundingBox(); const x = b.x + b.width / 2, y = b.y + b.height * 0.8; await page.mouse.move(x, y); await page.mouse.down(); await page.waitForTimeout(100); await page.mouse.move(x + 200, y, { steps: 10 }); await page.waitForTimeout(100); await page.mouse.up(); }"
  ```

- **閾値。** 次を実行する。`threshold` が `3000W` から約 `2300W` に下がり、見出しは変わらない。

  ```bash
  $V browser run-code "async page => { const b = await page.locator('.recharts-wrapper rect[style*=ns-resize]').boundingBox(); const x = b.x + b.width / 2, y = b.y + b.height / 2; await page.mouse.move(x, y); await page.mouse.down(); await page.waitForTimeout(100); await page.mouse.move(x, y + 40, { steps: 8 }); await page.waitForTimeout(100); await page.mouse.up(); }"
  ```

- **Proof。** 各操作の前後を `$V capture chart-<名前>` で保存する。

## Gotchas

- ホイールを止めてから確定まで 300 ms かかる。見出しは 1 秒待ってから読む。
- `mouse.down()` の直後に動かすとドラッグとして扱われない。100 ms 待つ。
- 閾値の線の上から始めたドラッグは横移動にならない。
- 動かした閾値は再読み込みで `3000W` に戻る。
