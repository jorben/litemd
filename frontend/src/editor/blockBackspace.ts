// LiteMd 所见即所得模式的块首退格语义（Backspace）。
//
// 原则：光标在块首按退格，先去掉这个块自身的格式，再按一次才与上一块合并；不把文字并进代码块。
//   - 标题（heading，含 Setext）：原地转为普通段落，保留文字；嵌在列表 / 引用里的标题也先去标题格式。
//   - 非空代码块（含 mermaid / 数学块等围栏块）块首：不动，避免代码并进上一段、丢失围栏与语言；
//     空代码块仍由 CodeBlock 自带的退格转为段落。
//   - 紧跟在代码块后的非空文本块块首：光标移到代码块末尾，不把文字并进代码源码；空段落仍走默认删除。
//   - 折叠块标题（detailsSummary）块首：不动，避免默认行为选中整个折叠块、再按一次误删整块。
//   - 列表项（listBackspace）、引用 / 提示块 / 脚注定义（默认 joinBackward 先移出容器）保持原有处理。
//
// 与 listBackspace 一样挂在 handleDOMEvents.keydown，优先级高于它（1001 > 1000），
// 保证「列表项里的标题」先去标题格式，再由下一次退格移出列表。
import { Extension } from "@tiptap/core";
import { Plugin, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import {
  isImeKeyEvent,
  isProseMirrorComposing,
  isProseMirrorInCompositionGrace,
} from "@/utils/imeGuard";

/** 只在「空选区、光标位于文本块开头」时返回该位置，其余情况不干预。 */
function cursorAtBlockStart(state: EditorState) {
  const { selection } = state;
  if (!(selection instanceof TextSelection) || !selection.empty) return null;
  const { $from } = selection;
  if (!$from.parent.isTextblock || $from.parentOffset !== 0) return null;
  return $from;
}

/**
 * 块首退格的处理决策。返回 true 表示已处理（可能只是拦下不动）。
 * 导出供单测直接调用。
 */
export function handleBlockBackspace(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  const $from = cursorAtBlockStart(state);
  if (!$from) return false;
  const block = $from.parent;
  const { schema } = state;

  // 标题：原地转为普通段落，保留源码行号与块前空行（保真写回、光标同步依赖它们）
  if (block.type.name === "heading") {
    const paragraph = schema.nodes.paragraph;
    if (!paragraph) return false;
    if (dispatch) {
      const attrs: Record<string, unknown> = {};
      for (const key of Object.keys(paragraph.spec.attrs ?? {})) {
        if (key in block.attrs) attrs[key] = block.attrs[key];
      }
      dispatch(
        state.tr
          .setBlockType($from.before(), $from.after(), paragraph, attrs)
          .setStoredMarks([])
          .scrollIntoView(),
      );
    }
    return true;
  }

  // 非空代码块块首：拦下不动
  if (block.type.spec.code && block.content.size > 0) return true;

  // 折叠块标题块首：拦下不动
  if (block.type.name === "detailsSummary") return true;

  // 紧跟在代码块后的非空文本块：光标移到代码块末尾
  if (block.content.size > 0 && $from.depth > 0) {
    const index = $from.index($from.depth - 1);
    if (index > 0) {
      const prev = $from.node($from.depth - 1).child(index - 1);
      if (prev.isTextblock && prev.type.spec.code) {
        if (dispatch) {
          const end = $from.before() - 1; // 上一块（代码块）内容末尾
          dispatch(state.tr.setSelection(TextSelection.create(state.doc, end)).scrollIntoView());
        }
        return true;
      }
    }
  }

  return false;
}

/** 键盘入口：过滤修饰键与输入法组合输入后交给 handleBlockBackspace。导出供单测使用。 */
export function handleBlockBackspaceKeydown(view: EditorView, event: KeyboardEvent): boolean {
  if (event.key !== "Backspace") return false;
  // 与 listBackspace 一致：Alt / Ctrl / Cmd + Backspace（删词、删行）走默认行为
  if (event.ctrlKey || event.metaKey || event.altKey) return false;
  if (isImeKeyEvent(event)) return false;
  if (isProseMirrorComposing(view) || isProseMirrorInCompositionGrace(view)) return false;
  if (!view.editable) return false;

  const handled = handleBlockBackspace(view.state, view.dispatch);
  if (handled) event.preventDefault();
  return handled;
}

/** 块首退格：先去掉块自身格式（标题），不把文字并进代码块。 */
export const blockBackspaceExtension = Extension.create({
  name: "blockBackspace",
  priority: 1001,
  addProseMirrorPlugins() {
    return [
      new Plugin({
        props: {
          handleDOMEvents: {
            keydown: handleBlockBackspaceKeydown,
          },
        },
      }),
    ];
  },
});
