import { describe, expect, it } from "vitest";
import { outlineHidden, outlineTree, visibleAnchor } from "./outline";

const H = (...ls: number[]) => ls.map((level, i) => ({ level, text: `h${i}` }));

describe("大纲层级（F7.1）", () => {
  it("按级别建树，跳级与从 H2 起都能处理", () => {
    const t = outlineTree(H(2, 3, 5, 3, 2, 1, 4));
    expect(t.parent).toEqual([-1, 0, 1, 0, -1, -1, 5]);
    expect(t.depth).toEqual([0, 1, 2, 1, 0, 0, 1]);
    expect(t.hasKids).toEqual([true, true, false, false, false, true, false]);
  });
  it("同名标题用序号区分折叠键", () => {
    const t = outlineTree([{ level: 2, text: "a" }, { level: 2, text: "a" }]);
    expect(t.keys).toEqual(["2|a|0", "2|a|1"]);
  });
  it("折叠隐藏所有后代，高亮落到可见祖先", () => {
    const t = outlineTree(H(1, 2, 3, 2, 1));
    const hidden = outlineHidden(t, new Set([t.keys[1]!]));
    expect(hidden).toEqual([false, false, true, false, false]);
    expect(visibleAnchor(t, hidden, 2)).toBe(1);
    const all = outlineHidden(t, new Set([t.keys[0]!, t.keys[1]!]));
    expect(all).toEqual([false, true, true, true, false]);
    expect(visibleAnchor(t, all, 2)).toBe(0);
    expect(visibleAnchor(t, all, 4)).toBe(4);
  });
});
