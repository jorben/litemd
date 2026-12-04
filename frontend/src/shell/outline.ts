/** 大纲的层级结构与折叠（F7.1）：纯函数，便于单测。 */
export interface OutlineHead {
  level: number;
  text: string;
}
export interface OutlineTree {
  /** 父标题下标（最近的、级别更高的前置标题），顶层为 -1 */
  parent: number[];
  /** 树深度，顶层为 0（文档从 H2 起时 H2 即顶层） */
  depth: number[];
  hasKids: boolean[];
  /** 折叠状态的稳定键：级别 + 文本 + 同名序号，重新渲染（编辑、切模式）后折叠状态不丢 */
  keys: string[];
}

export function outlineTree(heads: OutlineHead[]): OutlineTree {
  const parent: number[] = [];
  const depth: number[] = [];
  const hasKids = heads.map(() => false);
  const keys: string[] = [];
  const seen = new Map<string, number>();
  const stack: number[] = [];
  heads.forEach((h, i) => {
    while (stack.length && heads[stack[stack.length - 1]!]!.level >= h.level) stack.pop();
    const p = stack.length ? stack[stack.length - 1]! : -1;
    parent.push(p);
    depth.push(p < 0 ? 0 : depth[p]! + 1);
    if (p >= 0) hasKids[p] = true;
    stack.push(i);
    const base = `${h.level}|${h.text}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    keys.push(`${base}|${n}`);
  });
  return { parent, depth, hasKids, keys };
}

/** 每个标题是否因祖先折叠而隐藏。 */
export function outlineHidden(tree: OutlineTree, collapsed: ReadonlySet<string>): boolean[] {
  const hidden: boolean[] = [];
  tree.parent.forEach((p, i) => {
    hidden[i] = p >= 0 && (hidden[p]! || collapsed.has(tree.keys[p]!));
  });
  return hidden;
}

/** 当前标题被折叠隐藏时，高亮落到最近的可见祖先上。 */
export function visibleAnchor(tree: OutlineTree, hidden: boolean[], i: number): number {
  while (i >= 0 && hidden[i]) i = tree.parent[i]!;
  return i;
}
