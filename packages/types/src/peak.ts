import type { PowerLog } from "./models";

/**
 * 描画・高負荷判定に使う瞬時電力。
 * バケット集約後は watts が平均なので、watts_max があればそちらを主信号にする。
 */
export function peakWatts(log: Pick<PowerLog, "watts" | "watts_max">): number {
  return log.watts_max ?? log.watts;
}
