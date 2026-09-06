#!/usr/bin/env node
/**
 * ビルド後の CSS に、DailySummary のカードが使う色クラスが実際に出力されて
 * いるか検証する。
 *
 * Tailwind は静的解析でクラス名を収集するため、`bg-${color}-50` のように
 * 組み立てたクラスは CSS に出力されない。この不具合は DOM ベースのテストでは
 * 検出できない（テンプレートリテラルは実行時には正しいクラス文字列を生成する
 * ので、DOM 上は正常に見える）。さらにテストファイル中にクラス名をリテラルで
 * 書くと、それ自体が Tailwind のスキャン対象に入って出力を偽装してしまう。
 *
 * したがって検証は成果物に対して行う。
 *
 * 使い方: dashboard をビルドした後に `node scripts/verify-dashboard-css.mjs`
 */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const DIST = "apps/dashboard/dist/assets";

/** DailySummary の 4 枚のカードが必要とするユーティリティ */
const REQUIRED = [
  "bg-blue-50",
  "border-blue-100",
  "bg-red-50",
  "border-red-100",
  "bg-green-50",
  "border-green-100",
  "bg-yellow-50",
  "border-yellow-100",
];

let files;
try {
  files = readdirSync(DIST).filter((f) => f.endsWith(".css"));
} catch {
  console.error(`error: ${DIST} が見つかりません。先に dashboard をビルドしてください。`);
  process.exit(1);
}

if (files.length === 0) {
  console.error(`error: ${DIST} に CSS がありません。先に dashboard をビルドしてください。`);
  process.exit(1);
}

const css = files.map((f) => readFileSync(join(DIST, f), "utf8")).join("\n");
const missing = REQUIRED.filter((cls) => !css.includes(`.${cls}`));

if (missing.length > 0) {
  console.error("error: 次のユーティリティがビルド後の CSS に出力されていません:");
  for (const cls of missing) console.error(`  .${cls}`);
  console.error(
    "\nクラス名はソース中にリテラルで書く必要があります。" +
      "`bg-${color}-50` のような組み立ては Tailwind が検出できません。",
  );
  process.exit(1);
}

console.log(`ok: 必須ユーティリティ ${REQUIRED.length} 件をすべて確認 (${files.join(", ")})`);
