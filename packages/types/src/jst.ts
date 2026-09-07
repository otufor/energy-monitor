/** D1 の ts は UTC。暦日比較は必ずこの式で JST に直してから行う。 */
export const SQL_JST_DAY = "date(ts, '+9 hours')";

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** D1 の ts は UTC で保存されるため、JST に直してから日付を取り出す */
export const toJstDateString = (d: Date): string =>
  new Date(d.getTime() + JST_OFFSET_MS).toISOString().slice(0, 10);

/**
 * 直前に終了した JST の日付を返す。
 * JST 0 時台に走る cron から「昨日ぶん」を指すために使う。
 */
export const previousJstDate = (now: Date): string =>
  toJstDateString(new Date(now.getTime() - 24 * 60 * 60 * 1000));

/** いまの瞬間が属する JST の暦日。DailySummary の「今日」はこれを使う。 */
export const todayJstDateString = (now: Date = new Date()): string => toJstDateString(now);

const toUtcDbTimestamp = (d: Date): string =>
  d
    .toISOString()
    .replace("T", " ")
    .replace(/\.\d{3}Z$/, "");

/**
 * JST 暦日の半開区間 [from, to) を、D1 の ts 列と比較できる UTC 文字列にする。
 * `date(ts, '+9 hours') = ?` は ts のインデックスを使えず、行が増えると D1 が 500 になる。
 */
export function jstDayUtcBounds(date: string): { fromUtc: string; toUtc: string } {
  const from = new Date(`${date}T00:00:00+09:00`);
  const to = new Date(from.getTime() + 24 * 60 * 60 * 1000);
  return { fromUtc: toUtcDbTimestamp(from), toUtc: toUtcDbTimestamp(to) };
}
