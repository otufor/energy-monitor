# TODO

## 優先度: 高

- [ ] **PowerChart: タッチ操作対応**
  - `mousemove/mouseup` に加えて `touchmove/touchend` を追加
  - ピンチズームでホイールズームに相当する操作を実現

## 優先度: 中

- [ ] **PowerChart: ChartBody の状態管理をリファクタ**
  - 13個のプロパティをバケツリレーしている `ChartBodyProps` を整理
  - `isDragging` / `thresholdDragging` 系を `useChartInteraction()` カスタムフックに抽出

- [ ] **DailySummary: 過去日比較機能**
  - 前日比の差分表示（`+300W`, `-2kWh` 等）
  - 週次グラフ（棒グラフで7日分の kWh 比較）

- [ ] **閾値の同期**
  - UI 側の閾値（localStorage）と Workers 側のアラート閾値が別管理
  - `GET/PUT /api/config/threshold` エンドポイントを追加してサーバー側と同期

## 優先度: 低

- [ ] **テスト: カバレッジ拡充**
  - `usePowerData.test.ts` で React Query の動作確認
  - `usePowerData.test.ts` で React Query の動作確認

- [ ] **PowerChart: isError 表示の改善**
  - `isError || !data` でエラーと空データを区別できていない
  - エラー時と空データ時でメッセージを分けてUXを向上

- [x] **Workers: 通知失敗でデータ収集が恒久停止する**
  - オーバーフロー通知を INSERT より前に await していたため、通知が throw すると
    計測値が記録されず、prev が更新されないまま毎分失敗し続けて復旧しなくなっていた
  - `tryNotify` を失敗境界として追加し、「判定 → INSERT → 通知」の順に組み替え

- [x] **Dashboard: DailySummary のカード色が CSS に出力されない**
  - `bg-${color}-50` と動的生成していたため Tailwind が検出できず無色だった
  - リテラル指定に変更し、`scripts/verify-dashboard-css.mjs` で成果物を検査

- [x] **Workers: 大きな時間範囲の間引き**
  - `/api/power/{recent,range}` が期間幅に応じてサーバー側でバケット集約する
  - 件数で打ち切らず粒度を落とすため、常に全期間がカバーされる
  - ピークは平均で潰さず `watts_max` として併せて返す

- [x] **CI: PR とデプロイ前の検証**
  - `.github/workflows/ci.yml` を追加し、デプロイ前にも検証 step を挿入

- [x] **Workers: オーバーフロー検知が有効桁数を使っていない**
  - `maxCount` を使い、上限付近からの減少（一周）と、それ以外の減少
    （メーター交換・データ異常）を区別して通知し分ける

- [x] **Workers: 日次 CSV アーカイブの cron が無効のまま**
  - `scheduled()` が `event.cron` を見ておらず常に収集だけしていた
  - cron を分岐し、UTC 15:30（JST 翌 0:30）に前日ぶんを R2 へ退避

- [x] **Workers: LINE Notify のエラーを握り潰している**
  - `collector.ts` の `notifyLine` が HTTP エラー（401, 429等）を無音でスルー
  - `if (!res.ok) throw new Error(...)` を追加する

- [x] **Workers: `toDb()` が UTC 以外の ISO オフセットを処理できない**
  - `/api/power/range` の `toDb()` で `+09:00` 等が残り SQLite 比較が壊れる
  - `new Date(iso).toISOString()` で正規化するよう修正

- [x] **Workers: `getFloat` が内部で `parseInt` を使っている**
  - `collector.ts` の `getFloat` を削除し `getInt(epc, 0)` に統合

- [x] **Workers: `cum_raw` が CSV エクスポートから欠落している**
  - `api.ts` の `/api/export/daily` の SQL に `cum_raw` を追加

- [x] **Dashboard: API キーヘッダーが未送信**
  - `usePowerData.ts` に `apiFetch` ヘルパーを追加し `X-Api-Key` と `r.ok` チェックを実装

- [x] **Security: `/dev/collect` が本番にデプロイされている**
  - `index.ts` の `/dev/collect` に API キー認証を追加

- [x] **Workers: `summary/:date` でデータ疎の場合に null フィールドが返る**
  - `COALESCE(MAX(cum_kwh) - MIN(cum_kwh), 0)` で null を 0 に変換

- [x] **Cleanup: `packages/utils` がプレースホルダーのまま**
  - スキャフォールドコードを削除（一度チェックが付いていたが実際には残っていたため、
    パッケージごと削除して CI と README の参照も除去した）
