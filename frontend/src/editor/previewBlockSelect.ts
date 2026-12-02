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

/** 选中整块时给编辑器根节点加的类：原生选区的底色由 shell.css 关掉。 */
export const NODE_SELECTION_CLASS = "lm-node-selection";

/**
 * 选中原子块时，ProseMirror 要给它设置一段 DOM 选区。块是整块（不可编辑的子节点、或被藏起来的源码），
 * 这段选区往往跨过一大片不连续的位置，浏览器会按它把中间那些块、内边距、块间空白统统涂成原生选中色，
 * 看起来像「从文档开头一路选中到这里」。ProseMirror 自带的 .ProseMirror-hideselection 只在它自己判定
 * 选区不可见时才加，实测在整块选中时不一定出现（真实应用里就没有），所以这里自己标一个类，
 * 只要选区是节点选中就不画原生底色——这种时候本来也没有文字要高亮。
 */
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
          /** 选区是不是节点选中（整块选中）；是就标记根节点。 */
          const syncClass = () => {
            const on = view.state.selection instanceof NodeSelection;
            if (view.dom.classList.contains(NODE_SELECTION_CLASS) !== on) view.dom.classList.toggle(NODE_SELECTION_CLASS, on);
          };
          syncClass();
          view.dom.addEventListener("mousedown", onDown, true);
          return {
            update: syncClass,
            destroy: () => {
              view.dom.removeEventListener("mousedown", onDown, true);
              view.dom.classList.remove(NODE_SELECTION_CLASS);
            },
          };
        },
      }),
    ];
  },
});
