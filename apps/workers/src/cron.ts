/**
 * 日次アーカイブの cron 式（UTC）。UTC 15:30 = JST 翌 0:30。
 * JST の 1 日が終わった直後に、その日ぶんの CSV を R2 へ退避する。
 * cloudflare.config.ts の triggers と一致させること。
 *
 * Worker エントリから値として export すると workerd が
 * ExportedHandler とみなして起動に失敗するため、ここへ隔離する。
 */
export const DAILY_EXPORT_CRON = "30 15 * * *";
