export const HOUR_MS = 60 * 60 * 1000;
export const DAY_MS = 24 * HOUR_MS;
export const JST_OFFSET_MS = 9 * HOUR_MS;
export const BASELINE_DAYS = 28;
export const LONG_RANGE_DAYS = 30;

export const fromDbTimestamp = (ts: string): number => Date.parse(ts.replace(" ", "T") + "Z");

export const toDbTimestamp = (time: number): string =>
  new Date(time).toISOString().slice(0, 19).replace("T", " ");

export const jstCalendar = (time: number): Date => new Date(time + JST_OFFSET_MS);

export const toJstTimestamp = (time: number): string =>
  jstCalendar(time).toISOString().slice(0, 19) + "+09:00";

export const startOfJstDay = (time: number): number =>
  Math.floor((time + JST_OFFSET_MS) / DAY_MS) * DAY_MS - JST_OFFSET_MS;
