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
