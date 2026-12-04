/**
 * 分屏同步滚动的锚点映射：两侧按同一组标题对齐，标题之间线性插值。
 * 纯滚动比例在代码块、图片、表格、公式等两侧高度差异大的内容上会明显错位。
 *
 * @param y        主动侧的内容坐标（通常是 scrollTop）
 * @param n        锚点个数（两侧一一对应）
 * @param fromTop  主动侧第 i 个锚点的内容坐标，随 i 单调不减
 * @param toTop    被带动侧第 i 个锚点的内容坐标
 * @param fromEnd  主动侧内容总高（末尾锚点）
 * @param toEnd    被带动侧内容总高
 * @returns 被带动侧对应的内容坐标
 */
export function mapByAnchors(
  y: number,
  n: number,
  fromTop: (i: number) => number,
  toTop: (i: number) => number,
  fromEnd: number,
  toEnd: number,
): number {
  // 二分找最后一个 fromTop(i) <= y 的锚点：只测量 O(log n) 个标题，滚动时不至于逐个读布局
  let lo = -1;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (fromTop(mid) <= y) lo = mid;
    else hi = mid - 1;
  }
  const a0 = lo < 0 ? 0 : fromTop(lo);
  const b0 = lo < 0 ? 0 : toTop(lo);
  const a1 = lo + 1 < n ? fromTop(lo + 1) : fromEnd;
  const b1 = lo + 1 < n ? toTop(lo + 1) : toEnd;
  const t = a1 > a0 ? Math.min(1, Math.max(0, (y - a0) / (a1 - a0))) : 0;
  return b0 + t * (b1 - b0);
}
