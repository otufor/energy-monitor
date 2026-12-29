/** 積算電力量単位 (EPC 0xE1) の値から kWh 換算係数を返す */
export function unitFactor(unitCode: number): number {
  // ECHONET Lite 規格: 0x00=1, 0x01=0.1, ..., 0x04=0.0001, 0x0A=10, ...
  const table: Record<number, number> = {
    0x00: 1,
    0x01: 0.1,
    0x02: 0.01,
    0x03: 0.001,
    0x04: 0.0001,
    0x0a: 10,
    0x0b: 100,
    0x0c: 1000,
    0x0d: 10000,
  };
  return table[unitCode] ?? 0.1; // 未定義時は最も一般的な 0.1 をデフォルト
}
