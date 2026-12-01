// 光标格式轻提示：所见即所得中，在正文左侧留白标出光标所在块的类型（H1–H6、引用、列表等），
// 行内格式（加粗、链接等）交给底栏显示。只是叠在滚动容器上的一个浮层，不进文档、不加 decoration，
// 不影响选区、输入法和写回。
import type { Editor } from "@tiptap/core";
import type { ResolvedPos } from "@tiptap/pm/model";
import { t } from "./i18n";

/** 光标所在最内层的「主要块」的标签；普通正文段落返回 null。depth 是该块所在层级。 */
export function blockLabel($pos: ResolvedPos): { label: string; depth: number } | null {
  for (let d = $pos.depth; d > 0; d--) {
    const node = $pos.node(d);
    switch (node.type.name) {
      case "heading": return { label: `H${node.attrs.level as number}`, depth: d };
      case "codeBlock": return { label: t("代码块"), depth: d };
      case "table": return { label: t("表格"), depth: d };
      case "blockquote": return { label: t("引用"), depth: d };
      case "alertBlock": return { label: t("提示块"), depth: d };
      case "detailsBlock": return { label: t("折叠块"), depth: d };
      case "listItem": {
        if (node.attrs.checked != null) return { label: t("任务列表"), depth: d };
        const list = $pos.node(d - 1).type.name;
        return { label: list === "orderedList" ? t("有序列表") : t("无序列表"), depth: d };
      }
    }
  }
  return null;
}

const MARKS: Array<[string, string]> = [["bold", "加粗"], ["italic", "斜体"], ["strike", "删除线"], ["code", "行内代码"], ["link", "链接"]];

/** 光标处（或选区内）生效的行内格式。空选区时含已设置、待输入的格式（storedMarks）。 */
export function inlineMarks(editor: Editor): string[] {
  return MARKS.filter(([name]) => editor.schema.marks[name] && editor.isActive(name)).map(([, label]) => t(label));
}

const GAP = 12; // 标签右边缘与正文左边缘的距离

/** 左侧块标签浮层。update() 返回底栏要显示的文字（块标签放不下时并入底栏）。 */
export class CaretHint {
  private tag: HTMLElement;

  constructor(private scroll: HTMLElement, private editor: Editor) {
    this.tag = document.createElement("div");
    this.tag.className = "lm-caret-tag";
    this.tag.setAttribute("aria-hidden", "true");
    scroll.appendChild(this.tag);
  }

  update(show: boolean): string {
    if (!show) {
      this.hide();
      return "";
    }
    const view = this.editor.view;
    const $head = view.state.selection.$head;
    const marks = inlineMarks(this.editor);
    const block = $head.parent.isTextblock ? blockLabel($head) : null;
    if (!block) {
      this.hide();
      return marks.join(" · ");
    }
    if (!this.place(block.label, $head, block.depth)) {
      this.hide();
      return [block.label, ...marks].join(" · ");
    }
    return marks.join(" · ");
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
