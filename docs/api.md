# Workers REST API 仕様

ベース URL: `https://energy-monitor-workers.<account>.workers.dev`

`GET` 系 API は公開、`POST` 系 API と `/dev/collect` は `X-Api-Key` ヘッダーで保護する。

---

## GET `/api/power/recent`

直近 N 分間の電力ログを時系列順で返す。

未指定の `resolution` は期間幅から自動決定する。24 時間以内は最大 2000 点（1 分粒度のまま）、1 日超は約 720 点（1 週間は 15 分、1 ヶ月は 1 時間）。点数が 2000 を超える明示指定は自動粒度へ落とす。

### クエリパラメータ

| パラメータ   | 型     | デフォルト | 説明                                         |
| ------------ | ------ | ---------- | -------------------------------------------- |
| `minutes`    | number | 60         | 取得する過去の分数（1〜43200、最大 30 日）   |
| `resolution` | number | 自動       | 集約粒度（秒）。未指定なら期間幅から自動決定 |

### レスポンス

```json
[
  {
    "ts": "2025-01-01 12:00:00",
    "watts": 1200,
    "ampere": 5.5,
    "cum_raw": 5167,
    "cum_kwh": 516.7
  }
]
```

| フィールド  | 型     | 説明                                                       |
| ----------- | ------ | ---------------------------------------------------------- |
| `ts`        | string | タイムスタンプ (UTC, `YYYY-MM-DD HH:MM:SS`)                |
| `watts`     | number | 瞬時電力 (W)                                               |
| `ampere`    | number | 瞬時電流 (A)                                               |
| `cum_raw`   | number | 積算電力量の生カウンタ値                                   |
| `cum_kwh`   | number | 実積算電力量 (kWh)。係数×単位適用済み                      |
| `watts_max` | number | バケット内の最大瞬時電力 (W)。**間引きが発生した場合のみ** |

### 例

```bash
# 直近 60 分（デフォルト）
curl https://.../api/power/recent

# 直近 24 時間（1440 分）
curl https://.../api/power/recent?minutes=1440

# 直近 1 週間（10080 分）
curl https://.../api/power/recent?minutes=10080

# 直近 1 ヶ月（43200 分）
curl https://.../api/power/recent?minutes=43200

# 5 分粒度を明示指定
curl "https://.../api/power/recent?minutes=1440&resolution=300"
```

---

## GET `/api/power/range`

指定した時刻範囲の電力ログを時系列順で返す。自動粒度の決め方は `/api/power/recent` と同じ。

### クエリパラメータ

| パラメータ   | 型     | 必須 | 説明                                         |
| ------------ | ------ | ---- | -------------------------------------------- |
| `from`       | string | ○    | 開始時刻（ISO 8601）                         |
| `to`         | string | ○    | 終了時刻（ISO 8601）                         |
| `resolution` | number | -    | 集約粒度（秒）。未指定なら期間幅から自動決定 |

`from` / `to` は `+09:00` のようなオフセット付き表記も受け付け、サーバー側で UTC に正規化する。

レスポンスの形式は `/api/power/recent` と同じ。

### 例

```bash
curl "https://.../api/power/range?from=2025-01-01T00:00:00Z&to=2025-01-02T00:00:00Z"
```

---

## 自動間引き（resolution）

生データは毎分 1 行なので、長い期間をそのまま返すとレスポンスが肥大化する
（1 年分でおよそ 52 万行）。そのため `/api/power/recent` と
`/api/power/range` は、期間幅に応じてサーバー側で自動的にバケット集約する。

`resolution` に指定できるのは次の値（秒）のみで、それ以外は 400 を返す。

| 値      | 粒度             |
| ------- | ---------------- |
| `60`    | 1 分（生データ） |
| `300`   | 5 分             |
| `900`   | 15 分            |
| `1800`  | 30 分            |
| `3600`  | 1 時間           |
| `10800` | 3 時間           |
| `21600` | 6 時間           |
| `86400` | 1 日             |

未指定時は、返却点数が 2000 点以内に収まる最小の粒度が選ばれる。
**件数で打ち切るのではなく粒度を落とす**ため、どれだけ長い期間を指定しても
常に全期間がカバーされる。

集約が発生した場合、`watts` はバケット内の平均値になる。ピークは高負荷
イベントの原因究明における主信号なので、平均に潰さず `watts_max` として
別フィールドで併せて返す。`cum_raw` / `cum_kwh` は単調増加カウンターなので
バケット内の最大値を返す。

> **注意**: 間引きが減らすのはレスポンスサイズと Workers の CPU 時間であり、
> D1 が走査する行数は指定期間に比例したままである。長期間クエリの読み取り
> コストを根本的に下げるには、集約テーブルの事前生成や生データの保持期間
> 設定が別途必要になる。

---

## GET `/api/summary/recent`

直近 N 分間のサマリー。ダッシュボードのライブ期間選択と揃える。チャート用の間引きはせず、生ログからピーク・平均・期間消費電力量を集計する。

### クエリパラメータ

| パラメータ | 型     | デフォルト | 説明                                       |
| ---------- | ------ | ---------- | ------------------------------------------ |
| `minutes`  | number | 60         | 取得する過去の分数（1〜43200、最大 30 日） |

### レスポンス

`GET /api/summary/:date` と同じフィールド。`date` は集計時点の JST 暦日。

### エラー

| ステータス | 条件                       |
| ---------- | -------------------------- |
| `400`      | `minutes` が範囲外         |
| `404`      | 期間内にデータが存在しない |

---

## GET `/api/summary/range`

任意の UTC 範囲のサマリー。ダッシュボードの履歴ナビ・ズーム範囲と揃える。生ログから集計する。

### クエリパラメータ

| パラメータ | 型     | 必須 | 説明                     |
| ---------- | ------ | ---- | ------------------------ |
| `from`     | string | ○    | 開始時刻（ISO 8601 UTC） |
| `to`       | string | ○    | 終了時刻（ISO 8601 UTC） |

### レスポンス

`GET /api/summary/:date` と同じフィールド。

### エラー

| ステータス | 条件                         |
| ---------- | ---------------------------- |
| `400`      | `from` / `to` 欠損または不正 |
| `404`      | 期間内にデータが存在しない   |

---

## GET `/api/summary/:date`

指定日の日次サマリーを返す。

### パスパラメータ

| パラメータ | 形式         | 例           |
| ---------- | ------------ | ------------ |
| `date`     | `YYYY-MM-DD` | `2025-01-01` |

### レスポンス

```json
{
  "date": "2025-01-01",
  "total_kwh": 12.5,
  "peak_watts": 2800,
  "peak_time": "2025-01-01 18:30:00",
  "avg_watts": 520,
  "cost_yen": 375
}
```

| フィールド   | 型     | 説明                                            |
| ------------ | ------ | ----------------------------------------------- |
| `date`       | string | 対象日                                          |
| `total_kwh`  | number | 期間消費電力量 (kWh)。wrap を含む積算差分の合計 |
| `peak_watts` | number | ピーク電力 (W)                                  |
| `peak_time`  | string | ピーク発生時刻                                  |
| `avg_watts`  | number | 平均電力 (W)                                    |
| `cost_yen`   | number | 電気代概算 (円)。`total_kwh × COST_PER_KWH`     |

### エラー

| ステータス | 条件                       |
| ---------- | -------------------------- |
| `404`      | 指定日のデータが存在しない |

### 例

```bash
curl https://.../api/summary/2025-01-01
```

---

## GET `/api/config`

collector と同じ高負荷閾値を返す。ダッシュボードと notebook がここを読む。

### レスポンス

```json
{ "alert_threshold_watts": 3000 }
```

`ALERT_THRESHOLD_WATTS` が未設定・非数のときは `3000`。

---

## POST `/api/export/daily`

指定日の全データを CSV に変換して R2 に保存する。
GitHub Actions の日次バッチから呼び出される。

### リクエストボディ

```json
{ "date": "2025-01-01" }
```

### レスポンス

```json
{ "ok": true, "rows": 1440 }
```

### 保存先

```
R2 バケット: energy-reports
キー:        daily/2025-01-01.csv
```

### CSV フォーマット

```csv
ts,watts,ampere,cum_raw,cum_kwh
2025-01-01 00:01:00,800,3.5,5001,500.1
2025-01-01 00:02:00,850,3.7,5002,500.2
```

---

### 認証

リクエストヘッダー:

```http
X-Api-Key: <API_KEY>
```

`API_KEY` は Cloudflare Workers Secrets に登録し、ローカル開発時は `apps/workers/.dev.vars` に保存する。

---

## Cron トリガー（内部）

REST API ではなく Workers の Scheduled Handler として動作する。

| スケジュール (UTC)           | 処理                                                                   |
| ---------------------------- | ---------------------------------------------------------------------- |
| `* * * * *`（毎分）          | Nature Remo API をポーリングして D1 に記録。閾値超過時に LINE 通知     |
| `30 15 * * *`（JST 翌 0:30） | 前日ぶん（JST）の電力ログを CSV にして R2 の `daily/<date>.csv` へ退避 |

`scheduled()` は `event.cron` で処理を振り分ける。日次アーカイブが失敗しても
例外を外に出さないため、毎分の収集を巻き込むことはない。

積算カウンターが減少した場合は、EPC 0xD7（有効桁数）から導いた上限値と比較して
通知を出し分ける。上限付近からの減少は正常な一周、そうでない減少はメーター交換
やデータ異常の可能性として扱う。

### 環境変数 / Secrets

| 名前                    | 種別   | 説明                                         |
| ----------------------- | ------ | -------------------------------------------- |
| `NATURE_TOKEN`          | Secret | Nature Remo API アクセストークン             |
| `LINE_TOKEN`            | Secret | LINE Notify トークン（サービス終了済み）     |
| `API_KEY`               | Secret | `POST` 系 API と `/dev/collect` の認証キー   |
| `COST_PER_KWH`          | Var    | 1 kWh あたりの電気代（円）。デフォルト `30`  |
| `ALERT_THRESHOLD_WATTS` | Var    | 高電力アラートの閾値（W）。デフォルト `3000` |

Secrets の登録（`apps/workers` で実行）:

```bash
vp exec cf workers secrets update NATURE_TOKEN --worker energy-monitor-workers --type secret_text
vp exec cf workers secrets update LINE_TOKEN --worker energy-monitor-workers --type secret_text
vp exec cf workers secrets update API_KEY --worker energy-monitor-workers --type secret_text
```

---

## D1 スキーマ

```sql
CREATE TABLE power_log (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  ts       TEXT    NOT NULL,          -- UTC タイムスタンプ
  watts    REAL    NOT NULL,          -- 瞬時電力 (W)
  ampere   REAL    NOT NULL,          -- 瞬時電流 (A)
  cum_raw  INTEGER NOT NULL,          -- 積算電力量の生カウンタ値
  cum_kwh  REAL    NOT NULL           -- 実積算電力量 (kWh)
);

CREATE INDEX idx_power_log_ts ON power_log (ts);
```
