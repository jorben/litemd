// 光标格式轻提示：所见即所得中，在正文左侧留白标出光标所在块的类型（H1–H6、引用、列表等），
// 底栏显示完整的样式链（块由外到内，再接加粗、链接等行内格式）。只是叠在滚动容器上的一个浮层，不进文档、不加 decoration，
// 不影响选区、输入法和写回。
import type { Editor } from "@tiptap/core";
import type { ResolvedPos } from "@tiptap/pm/model";
import { NodeSelection, type Selection } from "@tiptap/pm/state";
import { t } from "./i18n";

export interface BlockStep {
  label: string;
  depth: number;
}

/** 选中的原子节点（分隔线、块级/行内图片）对应的标签。 */
function selectedNodeInfo(selection: Selection): { label: string; isBlock: boolean; pos: number } | null {
  if (!(selection instanceof NodeSelection)) return null;
  switch (selection.node.type.name) {
    case "horizontalRule": return { label: t("分隔线"), isBlock: true, pos: selection.from };
    case "block_image": return { label: t("图片"), isBlock: true, pos: selection.from };
    case "image": return { label: t("图片"), isBlock: false, pos: selection.from };
    case "codeBlock": {
      const lang = String(selection.node.attrs.language ?? "").toLowerCase();
      return { label: lang === "$$math$$" || lang === "latex" ? t("公式块") : t("代码块"), isBlock: true, pos: selection.from };
    }
  }
  return null;
}

/** 选区对应的完整块样式链（含选中的分隔线与图片）。 */
export function selectionBlockChain(selection: Selection): string[] {
  const blocks = blockChain(selection.$head).map((b) => b.label);
  const node = selectedNodeInfo(selection);
  if (node) blocks.push(node.label);
  return blocks;
}

/** 单个节点的块标签；不是「主要块」（段落、列表容器、表格行与单元格等）返回 null。 */
function nodeLabel($pos: ResolvedPos, d: number): string | null {
  const node = $pos.node(d);
  switch (node.type.name) {
    case "heading": return `H${node.attrs.level as number}`;
    case "codeBlock": return t("代码块");
    case "table": return t("表格");
    case "blockquote": return t("引用");
    case "alertBlock": return t("提示块");
    case "detailsBlock": return t("折叠块");
    // 列表按列表项计一层：嵌套列表会显示为「无序列表 › 无序列表」
    case "listItem":
      if (node.attrs.checked != null) return t("任务列表");
      return $pos.node(d - 1).type.name === "orderedList" ? t("有序列表") : t("无序列表");
  }
  return null;
}

/** 光标所在位置由外到内的块样式链，例如 [引用, 无序列表, H2]；普通正文段落为空数组。 */
export function blockChain($pos: ResolvedPos): BlockStep[] {
  const out: BlockStep[] = [];
  for (let d = 1; d <= $pos.depth; d++) {
    const label = nodeLabel($pos, d);
    if (label) out.push({ label, depth: d });
  }
  return out;
}

/** 光标所在最内层的「主要块」；普通正文段落返回 null。 */
export function blockLabel($pos: ResolvedPos): BlockStep | null {
  return blockChain($pos).at(-1) ?? null;
}

const MARKS: Array<[string, string]> = [["bold", "加粗"], ["italic", "斜体"], ["strike", "删除线"], ["highlight", "高亮"], ["code", "行内代码"], ["link", "链接"]];

/** 光标处（或选区内）生效的行内格式。空选区时含已设置、待输入的格式（storedMarks）。 */
export function inlineMarks(editor: Editor): string[] {
  return MARKS.filter(([name]) => editor.schema.marks[name] && editor.isActive(name)).map(([, label]) => t(label));
}

const GAP = 12; // 标签右边缘与正文左边缘的距离

/** 底栏的样式链：块由外到内，再接行内格式。 */
export interface FormatChain {
  blocks: string[];
  marks: string[];
}

/** 左侧块标签浮层；update() 同时返回底栏要显示的完整样式链。 */
export class CaretHint {
  private tag: HTMLElement;

  constructor(private scroll: HTMLElement, private editor: Editor) {
    this.tag = document.createElement("div");
    this.tag.className = "lm-caret-tag";
    this.tag.setAttribute("aria-hidden", "true");
    scroll.appendChild(this.tag);
  }

  /** showTag：是否显示左侧标签（需编辑器有焦点）；showChain：是否计算底栏样式链。 */
  update(showTag: boolean, showChain: boolean): FormatChain | null {
    const sel = this.editor.state.selection;
    const $head = sel.$head;
    const chain = blockChain($head);
    const selNode = selectedNodeInfo(sel);
    if (!showTag) this.hide();
    else if (selNode?.isBlock) {
      if (!this.placeAtNode(selNode.label, selNode.pos)) this.hide();
    } else {
      const inner = $head.parent.isTextblock ? chain.at(-1) : undefined;
      if (!inner || !this.place(inner.label, $head, inner.depth)) this.hide();
    }
    if (!showChain) return null;
    const blocks = chain.map((b) => b.label);
    if (selNode) blocks.push(selNode.label);
    return { blocks, marks: selNode?.isBlock ? [] : inlineMarks(this.editor) };
  }

  private placeAtNode(label: string, pos: number): boolean {
    const view = this.editor.view;
    let dom = view.nodeDOM(pos);
    // 只显示预览的代码块（公式、Mermaid）源码被隐藏，标签对齐到它后面的预览
    if (dom instanceof HTMLElement && dom.classList.contains("code-block-preview-only") && dom.nextElementSibling instanceof HTMLElement) {
      dom = dom.nextElementSibling;
    }
    if (!(dom instanceof HTMLElement)) return false;
    if (this.tag.textContent !== label) this.tag.textContent = label;
    const sr = this.scroll.getBoundingClientRect();
    const pm = view.dom.getBoundingClientRect();
    const padLeft = parseFloat(getComputedStyle(view.dom).paddingLeft) || 0;
    const rect = dom.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return false;
    const right = Math.min(pm.left + padLeft, rect.left) - GAP;
    const w = this.tag.offsetWidth;
    if (right - w < sr.left + 4) return false;
    const h = this.tag.offsetHeight;
    // 分隔线居中对齐；较高的块级图片靠上方对齐，不漂在远处
    const anchorY = rect.top + Math.min(rect.height / 2, 24);
    const top = anchorY - h / 2 - sr.top + this.scroll.scrollTop;
    const left = right - w - sr.left + this.scroll.scrollLeft;
    this.tag.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
    this.tag.classList.add("on");
    return true;
  }

  private place(label: string, $head: ResolvedPos, depth: number): boolean {
    const view = this.editor.view;
    if (this.tag.textContent !== label) this.tag.textContent = label;
    const sr = this.scroll.getBoundingClientRect();
    const pm = view.dom.getBoundingClientRect();
    const padLeft = parseFloat(getComputedStyle(view.dom).paddingLeft) || 0;
    // 表格等可能伸进左侧留白：以正文左边缘和该块自身左边缘中更靠左的一个为准
    const blockDom = view.nodeDOM($head.before(depth));
    const blockLeft = blockDom instanceof HTMLElement ? blockDom.getBoundingClientRect().left : Infinity;
    const right = Math.min(pm.left + padLeft, blockLeft) - GAP;
    const w = this.tag.offsetWidth;
    if (right - w < sr.left + 4) return false;
    // 与光标所在文本块的首行垂直居中
    let line: { top: number; bottom: number };
    try {
      line = view.coordsAtPos($head.start());
    } catch {
      return false;
    }
    const h = this.tag.offsetHeight;
    const top = (line.top + line.bottom) / 2 - h / 2 - sr.top + this.scroll.scrollTop;
    const left = right - w - sr.left + this.scroll.scrollLeft;
    this.tag.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
    this.tag.classList.add("on");
    return true;
  }

  private hide(): void {
    this.tag.classList.remove("on");
  }

  destroy(): void {
    this.tag.remove();
  }
}
