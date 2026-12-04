import { describe, expect, it } from "vitest";
import { mapByAnchors } from "./splitScroll";

describe("分屏锚点映射", () => {
  const src = [100, 300, 1000];
  const pre = [200, 900, 1200];
  const map = (y: number) => mapByAnchors(y, 3, (i) => src[i]!, (i) => pre[i]!, 2000, 3000);

  it("落在标题上时两侧对齐", () => {
    expect(map(100)).toBe(200);
    expect(map(300)).toBe(900);
    expect(map(1000)).toBe(1200);
  });
  it("标题之间线性插值，首个标题之前从 0 起，末个之后到总高", () => {
    expect(map(200)).toBe(550);
    expect(map(50)).toBe(100);
    expect(map(0)).toBe(0);
    expect(map(1500)).toBe(2100);
    expect(map(2000)).toBe(3000);
  });
  it("没有锚点时退化为按比例", () => {
    expect(mapByAnchors(500, 0, () => 0, () => 0, 1000, 3000)).toBe(1500);
  });
  it("只测量 O(log n) 个锚点", () => {
    const tops = Array.from({ length: 1024 }, (_, i) => i * 10);
    let reads = 0;
    mapByAnchors(5000, tops.length, (i) => (reads++, tops[i]!), (i) => tops[i]!, 20000, 20000);
    expect(reads).toBeLessThan(16);
  });
});
