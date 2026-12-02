// 所见即所得中单击公式块、Mermaid 等「只显示预览」的代码块：选中整块（NodeSelection），可删除、复制。
// codePreview 的预览控件在 mousedown 上 preventDefault（双击进入编辑时不选中文字），ProseMirror 因此
// 忽略这次按下，单击没有任何反应。这里在捕获阶段、先于控件处理：可编辑时单击选中块；双击仍由控件进入
// 源码编辑；控件里的按钮（导出、缩放复位等）不处理；预览模式不可编辑，不选中。
import { Extension } from "@tiptap/core";
import { NodeSelection, Plugin } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";

/** target 所在的预览控件对应的代码块位置；不是只显示预览的代码块时返回 null。 */
export function previewBlockAt(view: EditorView, target: EventTarget | null): number | null {
  const el = target instanceof Element ? target.closest(".code-block-preview") : null;
  if (!el || !view.dom.contains(el)) return null;
  if (!el.previousElementSibling?.classList.contains("code-block-preview-only")) return null;
  let end: number;
  try {
    end = view.posAtDOM(el, 0); // 控件挂在代码块末尾（side 1）
  } catch {
    return null;
  }
  const node = view.state.doc.resolve(end).nodeBefore;
  if (!node || (node.type.name !== "codeBlock" && node.type.name !== "code_block")) return null;
  return end - node.nodeSize;
}

export const previewBlockSelectExtension = Extension.create({
  name: "previewBlockSelect",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        view(view) {
          const onDown = (e: MouseEvent) => {
            if (!view.editable || e.button !== 0 || e.detail > 1) return;
            if (e.target instanceof Element && e.target.closest("button, a, input, select, textarea")) return;
            const pos = previewBlockAt(view, e.target);
            if (pos === null) return;
            const sel = NodeSelection.create(view.state.doc, pos);
            if (!view.state.selection.eq(sel)) view.dispatch(view.state.tr.setSelection(sel));
            view.focus();
          };
          view.dom.addEventListener("mousedown", onDown, true);
          return { destroy: () => view.dom.removeEventListener("mousedown", onDown, true) };
        },
      }),
    ];
  },
});
