// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { TextSelection } from "@tiptap/pm/state";
import { WysiwygEditor } from "./wysiwyg";
import { handleBlockBackspaceKeydown } from "./blockBackspace";

const editors: WysiwygEditor[] = [];

afterEach(() => {
  for (const ed of editors.splice(0)) {
    ed.editor.destroy();
  }
  document.body.innerHTML = "";
});

function make(text: string) {
  const el = document.createElement("div");
  document.body.appendChild(el);
  const ed = new WysiwygEditor({ element: el, text, editable: true });
  ed.editor.commands.focus();
  editors.push(ed);
  return ed;
}

function backspaceEvent(opts: { altKey?: boolean; keyCode?: number } = {}) {
  return new KeyboardEvent("keydown", {
    key: "Backspace",
    keyCode: opts.keyCode ?? 8,
    altKey: !!opts.altKey,
    bubbles: true,
    cancelable: true,
  });
}

/**
 * 模拟真实按下 Backspace：先派发 DOM keydown（handleDOMEvents：blockBackspace、listBackspace、autoPair），
 * 未被拦下时再走 handleKeyDown → keymap 链（Tiptap 核心 / CodeBlock 的退格）。
 */
function pressBackspace(ed: WysiwygEditor) {
  const view = ed.editor.view;
  const event = backspaceEvent();
  view.dom.dispatchEvent(event);
  if (!event.defaultPrevented) view.someProp("handleKeyDown", (f) => f(view, event));
}

/** 把光标放到第 occurrence 个「以 needle 开头」的文本节点开头。 */
function cursorAtTextStart(ed: WysiwygEditor, needle: string, occurrence = 0) {
  let found = -1;
  let n = 0;
  ed.doc.descendants((node, pos) => {
    if (found >= 0 || !node.isText || !node.text?.startsWith(needle)) return;
    if (n++ === occurrence) found = pos;
  });
  if (found < 0) throw new Error(`text not found: ${needle}`);
  ed.editor.commands.setTextSelection(found);
}

/** 光标所在位置从文档根到文本块的节点类型路径。 */
function cursorPath(ed: WysiwygEditor) {
  const { $from } = ed.editor.state.selection;
  return Array.from({ length: $from.depth + 1 }, (_, d) => $from.node(d).type.name).join(">");
}

describe("所见即所得块首退格（blockBackspace）", () => {
  describe("标题：先转为普通段落", () => {
    it("段落后的标题：第一次退格转为段落，第二次才与上一段合并", () => {
      const ed = make("前文\n\n## 标题\n");
      cursorAtTextStart(ed, "标题");

      pressBackspace(ed);
      expect(cursorPath(ed)).toBe("doc>paragraph");
      expect(ed.editor.state.selection.$from.parentOffset).toBe(0);
      expect(ed.serialize()).toBe("前文\n\n标题\n");

      pressBackspace(ed);
      expect(ed.serialize()).toBe("前文标题\n");
    });

    it("首块标题：转为段落（原先按退格没有反应）", () => {
      const ed = make("# 标题\n\n后文\n");
      cursorAtTextStart(ed, "标题");

      pressBackspace(ed);
      expect(ed.doc.child(0).type.name).toBe("paragraph");
      expect(ed.serialize()).toBe("标题\n\n后文\n");
    });

    it("Setext 标题同样转为段落", () => {
      const ed = make("前文\n\n标题\n===\n");
      cursorAtTextStart(ed, "标题");

      pressBackspace(ed);
      expect(ed.serialize()).toBe("前文\n\n标题\n");
    });

    it("标题前是代码块：转为段落，文字不并进代码块", () => {
      const ed = make("```\ncode\n```\n\n## 标题\n");
      cursorAtTextStart(ed, "标题");

      pressBackspace(ed);
      expect(ed.serialize()).toBe("```\ncode\n```\n\n标题\n");
    });

    it("标题前是列表：转为段落，不并进列表项", () => {
      const ed = make("- 项\n\n## 标题\n");
      cursorAtTextStart(ed, "标题");

      pressBackspace(ed);
      expect(ed.serialize()).toBe("- 项\n\n标题\n");
    });

    it("保留行内格式，只去掉标题格式", () => {
      const ed = make("前文\n\n## **粗**体\n");
      cursorAtTextStart(ed, "粗");

      pressBackspace(ed);
      expect(ed.serialize()).toBe("前文\n\n**粗**体\n");
    });

    it("列表项里的标题：先去标题格式，再按一次由 listBackspace 移出列表", () => {
      const ed = make("前文\n\n- ## 列标题\n");
      cursorAtTextStart(ed, "列标题");

      pressBackspace(ed);
      expect(cursorPath(ed)).toBe("doc>bulletList>listItem>paragraph");
      expect(ed.serialize()).toBe("前文\n\n- 列标题\n");

      pressBackspace(ed);
      expect(cursorPath(ed)).toBe("doc>paragraph");
      expect(ed.serialize()).toBe("前文\n\n列标题\n");
    });

    it("引用里的标题：先去标题格式，留在引用内", () => {
      const ed = make("前文\n\n> ## 引标题\n");
      cursorAtTextStart(ed, "引标题");

      pressBackspace(ed);
      expect(cursorPath(ed)).toBe("doc>blockquote>paragraph");
      expect(ed.serialize()).toBe("前文\n\n> 引标题\n");
    });

    it("标题行中按退格：不拦截，交给默认删字", () => {
      const ed = make("## 标题\n");
      cursorAtTextStart(ed, "标题");
      const { from } = ed.editor.state.selection;
      ed.editor.commands.setTextSelection(from + 1);

      const event = backspaceEvent();
      expect(handleBlockBackspaceKeydown(ed.editor.view, event)).toBe(false);
      expect(event.defaultPrevented).toBe(false);
      expect(ed.serialize()).toBe("## 标题\n");
    });

    it("可撤销：撤销后回到原标题", () => {
      const ed = make("前文\n\n## 标题\n");
      cursorAtTextStart(ed, "标题");

      pressBackspace(ed);
      expect(ed.serialize()).toBe("前文\n\n标题\n");
      ed.editor.commands.undo();
      expect(ed.serialize()).toBe("前文\n\n## 标题\n");
    });
  });

  describe("代码块：非空块首不动", () => {
    it("非空代码块块首：文档不变，光标仍在代码块开头", () => {
      const ed = make("前文\n\n```js\na\nb\n```\n");
      cursorAtTextStart(ed, "a");

      pressBackspace(ed);
      expect(cursorPath(ed)).toBe("doc>codeBlock");
      expect(ed.editor.state.selection.$from.parentOffset).toBe(0);
      expect(ed.serialize()).toBe("前文\n\n```js\na\nb\n```\n");
    });

    it("首块非空代码块块首：不转为段落", () => {
      const ed = make("```js\ncode\n```\n\n后文\n");
      cursorAtTextStart(ed, "code");

      pressBackspace(ed);
      expect(ed.serialize()).toBe("```js\ncode\n```\n\n后文\n");
    });

    it("mermaid 与数学块同样不动", () => {
      const mermaid = make("前文\n\n```mermaid\ngraph TD\n```\n");
      cursorAtTextStart(mermaid, "graph");
      pressBackspace(mermaid);
      expect(mermaid.serialize()).toBe("前文\n\n```mermaid\ngraph TD\n```\n");

      const math = make("前文\n\n$$\nx^2\n$$\n");
      cursorAtTextStart(math, "x");
      pressBackspace(math);
      expect(math.serialize()).toBe("前文\n\n$$\nx^2\n$$\n");
    });

    it("代码块第二行行首：不拦截，交给默认删除换行", () => {
      const ed = make("```\na\nb\n```\n");
      const { state } = ed.editor;
      let pos = -1;
      ed.doc.descendants((node, p) => {
        if (pos < 0 && node.isText && node.text) pos = p + node.text.indexOf("b");
      });
      ed.editor.view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, pos)));

      expect(handleBlockBackspaceKeydown(ed.editor.view, backspaceEvent())).toBe(false);
    });

    it("空代码块：仍由 CodeBlock 自带退格转为段落", () => {
      const ed = make("前文\n\n后文\n");
      cursorAtTextStart(ed, "后文");
      ed.editor.commands.setCodeBlock();
      const { state } = ed.editor;
      const { $from } = state.selection;
      ed.editor.view.dispatch(state.tr.delete($from.start(), $from.end()));
      expect(cursorPath(ed)).toBe("doc>codeBlock");

      pressBackspace(ed);
      expect(cursorPath(ed)).toBe("doc>paragraph");
    });
  });

  describe("代码块后的文本块：不把文字并进代码块", () => {
    it("代码块后的段落块首：光标移到代码块末尾，文档不变", () => {
      const ed = make("```js\ncode\n```\n\n后文\n");
      cursorAtTextStart(ed, "后文");

      pressBackspace(ed);
      expect(cursorPath(ed)).toBe("doc>codeBlock");
      const { $from } = ed.editor.state.selection;
      expect($from.parentOffset).toBe($from.parent.content.size);
      expect(ed.serialize()).toBe("```js\ncode\n```\n\n后文\n");
    });

    it("数学块后的段落：不污染公式源码", () => {
      const ed = make("$$\nx\n$$\n\n后文\n");
      cursorAtTextStart(ed, "后文");

      pressBackspace(ed);
      expect(ed.serialize()).toBe("$$\nx\n$$\n\n后文\n");
    });

    it("引用内代码块后的段落：同样只移动光标", () => {
      const ed = make("> ```\n> code\n> ```\n>\n> 后文\n");
      cursorAtTextStart(ed, "后文");

      pressBackspace(ed);
      expect(cursorPath(ed)).toBe("doc>blockquote>codeBlock");
      expect(ed.serialize()).toBe("> ```\n> code\n> ```\n>\n> 后文\n");
    });

    it("代码块后的空段落：照常删除空段落", () => {
      const ed = make("```\ncode\n```\n\n后文\n");
      const { state } = ed.editor;
      const after = state.doc.child(0).nodeSize; // 代码块之后
      const tr = state.tr.insert(after, state.schema.nodes.paragraph!.create());
      tr.setSelection(TextSelection.create(tr.doc, after + 1));
      ed.editor.view.dispatch(tr);
      const count = ed.doc.childCount;
      expect(ed.doc.child(1).content.size).toBe(0);

      pressBackspace(ed);
      expect(ed.doc.childCount).toBe(count - 1);
      expect(cursorPath(ed)).toBe("doc>codeBlock");
      expect(ed.serialize()).toBe("```\ncode\n```\n\n后文\n");
    });
  });

  describe("折叠块标题：块首不动", () => {
    it("不再选中整个折叠块，连按两次也不会删掉它", () => {
      const text = "前文\n\n<details>\n<summary>摘要</summary>\n\n内容\n\n</details>\n";
      const ed = make(text);
      cursorAtTextStart(ed, "摘要");

      pressBackspace(ed);
      pressBackspace(ed);
      expect(ed.editor.state.selection).toBeInstanceOf(TextSelection);
      expect(cursorPath(ed)).toBe("doc>detailsBlock>detailsSummary");
      expect(ed.serialize()).toBe(text);
    });
  });

  describe("保持原有行为", () => {
    it("任务项：一次退格变为普通段落", () => {
      const ed = make("前文\n\n- [ ] 任务\n");
      cursorAtTextStart(ed, "任务");

      pressBackspace(ed);
      expect(ed.serialize()).toBe("前文\n\n任务\n");
    });

    it("引用首段：移出引用", () => {
      const ed = make("前文\n\n> 引用\n");
      cursorAtTextStart(ed, "引用");

      pressBackspace(ed);
      expect(ed.serialize()).toBe("前文\n\n引用\n");
    });

    it("普通段落：与上一段合并", () => {
      const ed = make("前文\n\n后文\n");
      cursorAtTextStart(ed, "后文");

      pressBackspace(ed);
      expect(ed.serialize()).toBe("前文后文\n");
    });

    it("修饰键与输入法组合输入不拦截", () => {
      const ed = make("前文\n\n## 标题\n");
      cursorAtTextStart(ed, "标题");
      const view = ed.editor.view;

      expect(handleBlockBackspaceKeydown(view, backspaceEvent({ altKey: true }))).toBe(false);
      expect(handleBlockBackspaceKeydown(view, backspaceEvent({ keyCode: 229 }))).toBe(false);
      expect(ed.doc.child(1).type.name).toBe("heading");
    });
  });
});
