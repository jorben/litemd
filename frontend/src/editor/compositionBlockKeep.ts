// 输入法上屏时保住文本块本身（macOS WebKit）。
//
// 组字内容占满整个文本块时——选中标题的全部文字后用输入法输入，或在删空的标题里用输入法输入——WebKit
// 在上屏前先发 deleteCompositionText 删掉组字文本；块变空后 WebKit 把整个块元素（如 <h1>）也删掉，只留下
// 一个裸 <br>。ProseMirror 读回 DOM，把这个块换成「只含一个硬换行的段落」，候选字随后插进这个段落：
// 标题变成了普通段落，块的源码行号等属性丢失，段落里还多出一个硬换行。
//
// 这里检查 ProseMirror 由组字期间的 DOM 变化生成的事务（带 composition 元数据）：某一步把一整个文本块
// 换成了只含硬换行的段落，就追加一个事务，把它还原成原来的块类型与属性、内容为空。追加的事务与原事务
// 一起渲染，WebKit 随后把候选字插进还原后的块里。
import { Extension } from "@tiptap/core";
import { Plugin, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { ReplaceStep } from "@tiptap/pm/transform";
import type { Node as PMNode } from "@tiptap/pm/model";

/** 只含硬换行（或为空）的段落：WebKit 删掉块元素后留下的裸 <br> 读回来就是它。 */
function isLeftoverParagraph(node: PMNode | null | undefined): node is PMNode {
  if (!node || node.type.name !== "paragraph") return false;
  let only = true;
  node.forEach((child) => {
    if (child.type.name !== "hardBreak") only = false;
  });
  return only;
}

interface Found {
  /** 被替换掉的原文本块 */
  block: PMNode;
  /** 它在最终文档里的位置 */
  pos: number;
}

/** 在一组事务里找出「整块被换成只含硬换行的段落」的组字步骤。导出供单测使用。 */
export function findReplacedBlocks(transactions: readonly Transaction[]): Found[] {
  const found: Found[] = [];
  transactions.forEach((tr, ti) => {
    if (!tr.getMeta("composition") || !tr.docChanged) return;
    tr.steps.forEach((step, si) => {
      if (!(step instanceof ReplaceStep)) return;
      const { from, to, slice } = step;
      if (slice.openStart !== 0 || slice.openEnd !== 0 || slice.content.childCount !== 1) return;
      if (!isLeftoverParagraph(slice.content.firstChild)) return;
      const before = tr.docs[si]!;
      const block = before.nodeAt(from);
      if (!block || !block.isTextblock || from + block.nodeSize !== to) return;
      // 映射到最终文档：本事务后面的步骤，加上之后的事务
      let pos = tr.mapping.slice(si + 1).map(from, 1);
      for (const later of transactions.slice(ti + 1)) pos = later.mapping.map(pos, 1);
      found.push({ block, pos });
    });
  });
  return found;
}

/** 生成还原事务；没有要还原的块时返回 null。导出供单测使用。 */
export function restoreReplacedBlocks(transactions: readonly Transaction[], state: EditorState): Transaction | null {
  const found = findReplacedBlocks(transactions);
  if (!found.length) return null;
  const tr = state.tr;
  let cursor: number | null = null;
  // 从后往前改，前面的位置不受影响
  for (const { block, pos } of found.sort((a, b) => b.pos - a.pos)) {
    const now = tr.doc.nodeAt(pos);
    if (!isLeftoverParagraph(now)) continue;
    const head = state.selection.head;
    tr.replaceWith(pos, pos + now.nodeSize, block.type.create(block.attrs));
    if (head >= pos && head <= pos + now.nodeSize) cursor = pos + 1; // 组字就在这个块里：光标放回块内
  }
  if (!tr.docChanged) return null;
  if (cursor !== null) tr.setSelection(TextSelection.create(tr.doc, cursor));
  // 算作组字输入：组字守卫照常放行，组字起点（compositionAnchor）留在块内
  return tr.setMeta("uiEvent", "composition");
}

/** 输入法上屏时保住被 WebKit 删掉的文本块（见文件头）。 */
export const compositionBlockKeepExtension = Extension.create({
  name: "compositionBlockKeep",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        appendTransaction: (transactions, _old, state) => restoreReplacedBlocks(transactions, state),
      }),
    ];
  },
});
