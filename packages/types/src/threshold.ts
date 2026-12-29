/** 高負荷とみなす瞬時電力の既定値 (W)。Workers env・チャート・notebook の共通フォールバック。 */
export const DEFAULT_ALERT_THRESHOLD_WATTS = 3000;

/** env 文字列を閾値として読む。未設定・非数は null（通知スキップ側に倒す）。 */
export function parseAlertThreshold(raw: string | undefined): number | null {
  const n = parseFloat(raw ?? "");
  return Number.isFinite(n) ? n : null;
}
