// `==高亮==` 的所见即所得标记（D13 修订：只启用高亮，`~` `^` `++` 仍按普通文本保留）。
// 渲染为 <mark>；Markdown 的解析与序列化由 vmark 管线的 remarkCustomInline（只启用 highlight）负责，
// 这里只定义 ProseMirror 的标记、命令和输入规则（粘贴 Markdown 走 markdownPaste 的管线解析）。
// 快捷键由 Go 菜单表统一导出（CmdOrCtrl+Shift+H），不在这里重复注册。
import { Mark, markInputRule, mergeAttributes } from "@tiptap/core";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    highlight: {
      setHighlight: () => ReturnType;
      toggleHighlight: () => ReturnType;
      unsetHighlight: () => ReturnType;
    };
  }
}

/** 输入 `==文字==` 时转为高亮；前面不能紧挨着 `=`（与加粗的 CJK 规则同理，中文前后无需空格）。 */
export const highlightInputRegex = /(?<=^|[^=])(==(?!\s)((?:[^=]+?))(?<!\s)==)$/;

export const Highlight = Mark.create({
  name: "highlight",
  // 换行不延续（newlineBehavior：行内格式在 Enter / Shift+Enter 后都不延续）
  keepOnSplit: false,

  addOptions() {
    return { HTMLAttributes: {} as Record<string, unknown> };
  },

  parseHTML() {
    return [{ tag: "mark" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["mark", mergeAttributes(this.options.HTMLAttributes, HTMLAttributes), 0];
  },

  addCommands() {
    return {
      setHighlight: () => ({ commands }) => commands.setMark(this.name),
      toggleHighlight: () => ({ commands }) => commands.toggleMark(this.name),
      unsetHighlight: () => ({ commands }) => commands.unsetMark(this.name),
    };
  },

  addInputRules() {
    return [markInputRule({ find: highlightInputRegex, type: this.type })];
  },
});
