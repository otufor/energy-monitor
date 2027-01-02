import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

const schema = readFileSync(new URL("../../workers/src/schema.sql", import.meta.url), "utf8");

export const HOUR = 60 * 60 * 1000;
export const DAY = 24 * HOUR;
export const JST_MIDNIGHT = Date.parse("2026-03-10T00:00:00+09:00");

export function createDb() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(schema);
  const insertReading = sqlite.prepare(
    "INSERT INTO power_log (ts, watts, ampere, cum_raw, cum_kwh) VALUES (?, ?, 0, ?, ?)",
  );
  const statements: string[] = [];

  function prepare(sql: string) {
    statements.push(sql);
    const statement = sqlite.prepare(sql);
    const bind = (...params: SQLInputValue[]) => ({
      all: () => ({ results: statement.all(...params) }),
      first: () => statement.get(...params) ?? null,
    });
    return { ...bind(), bind };
  }

  const db = {
    prepare,
    batch: (queries: ReturnType<ReturnType<typeof prepare>["bind"]>[]) =>
      queries.map((query) => query.all()),
  } as unknown as D1Database;

  return {
    db,
    sqlite,
    statements,
    insert(time: number, raw: number, watts = 500) {
      const ts = new Date(time).toISOString().slice(0, 19).replace("T", " ");
      insertReading.run(ts, watts, raw, raw / 10);
    },
  };
}
