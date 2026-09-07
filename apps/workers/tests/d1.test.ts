import { describe, it, expect } from "vite-plus/test";
import { withD1Retry } from "../src/d1";

describe("withD1Retry", () => {
  it("途中失敗しても次の試行で成功する", async () => {
    let n = 0;
    const result = await withD1Retry(async () => {
      n += 1;
      if (n < 3) throw new Error("busy");
      return "ok";
    });
    expect(result).toBe("ok");
    expect(n).toBe(3);
  });

  it("最後まで失敗したら例外を投げる", async () => {
    await expect(
      withD1Retry(() => {
        throw new Error("busy");
      }, 2),
    ).rejects.toThrow("busy");
  });
});
