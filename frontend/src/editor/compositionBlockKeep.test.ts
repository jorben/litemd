// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { TextSelection } from "@tiptap/pm/state";
import { WysiwygEditor } from "./wysiwyg";

const editors: WysiwygEditor[] = [];

afterEach(() => {
  for (const ed of editors.splice(0)) ed.editor.destroy();
  document.body.innerHTML = "";
});

function make(text: string) {
  const el = document.createElement("div");
  document.body.appendChild(el);
  const ed = new WysiwygEditor({ element: el, text, editable: true });
  editors.push(ed);
  return ed;
}

const compositionId = 1;

/** 组字输入：ProseMirror 由 DOM 变化生成的事务带 composition 元数据。 */
function compose(ed: WysiwygEditor, from: number, to: number, text: string) {
  const { view } = ed.editor;
  view.dispatch(view.state.tr.insertText(text, from, to).setMeta("composition", compositionId));
}

/** WebKit 上屏前删掉组字文本、连带删掉整个块元素：ProseMirror 读回「只含硬换行的段落」替换整块。 */
function webkitDropsBlock(ed: WysiwygEditor, blockPos: number) {
  const { view } = ed.editor;
  const { schema, doc } = view.state;
  const block = doc.nodeAt(blockPos)!;
  const leftover = schema.nodes.paragraph!.create(null, schema.nodes.hardBreak!.create());
  const tr = view.state.tr.replaceWith(blockPos, blockPos + block.nodeSize, leftover);
  // 与真机一致：ProseMirror 把光标放进读回的段落开头
  tr.setSelection(TextSelection.create(tr.doc, blockPos + 1));
  view.dispatch(tr.setMeta("composition", compositionId));
}

function first(ed: WysiwygEditor) {
  return ed.doc.child(0);
}

describe("输入法上屏时保住文本块（compositionBlockKeep）", () => {
  it("选中标题全部文字后用输入法输入：上屏后仍是标题（复现自真机日志）", () => {
    const ed = make("# 第一个标题\n\n正文一\n");
    const before = first(ed);
    compose(ed, 1, 1 + before.content.size, "w");
    compose(ed, 2, 2, "o");
    expect(first(ed).type.name).toBe("heading");

    webkitDropsBlock(ed, 0);
    expect(first(ed).type.name).toBe("heading");
    expect(first(ed).attrs.level).toBe(1);
    expect(first(ed).attrs.sourceLine).toBe(before.attrs.sourceLine);
    expect(first(ed).content.size).toBe(0);
    expect(ed.editor.state.selection.from).toBe(1);

    compose(ed, 1, 1, "我的");
    expect(ed.serialize()).toBe("# 我的\n\n正文一\n");
  });

  it("删空的标题里用输入法输入：上屏后仍是标题", () => {
    const ed = make("正文一\n\n## 第二个标题\n\n正文二\n");
    const pos = ed.doc.child(0).nodeSize;
    const h = ed.doc.child(1);
    ed.editor.view.dispatch(ed.editor.state.tr.delete(pos + 1, pos + 1 + h.content.size));
    compose(ed, pos + 1, pos + 1, "ha");

    webkitDropsBlock(ed, pos);
    compose(ed, pos + 1, pos + 1, "哈哈");
    expect(ed.doc.child(1).type.name).toBe("heading");
    expect(ed.doc.child(1).attrs.level).toBe(2);
    expect(ed.serialize()).toBe("正文一\n\n## 哈哈\n\n正文二\n");
  });

  it("普通段落：保留段落属性，不留多余的硬换行", () => {
    const ed = make("# 标题\n\n正文\n");
    const pos = ed.doc.child(0).nodeSize;
    const p = ed.doc.child(1);
    compose(ed, pos + 1, pos + 1 + p.content.size, "zh");
    webkitDropsBlock(ed, pos);
    compose(ed, pos + 1, pos + 1, "中文");
    const now = ed.doc.child(1);
    expect(now.type.name).toBe("paragraph");
    expect(now.attrs.sourceLine).toBe(p.attrs.sourceLine);
    expect(now.childCount).toBe(1);
    expect(ed.serialize()).toBe("# 标题\n\n中文\n");
  });

  it("不是组字输入的同样替换不干预（命令、粘贴等有意为之）", () => {
    const ed = make("# 标题\n\n正文\n");
    const { view } = ed.editor;
    const { schema } = view.state;
    const leftover = schema.nodes.paragraph!.create(null, schema.nodes.hardBreak!.create());
    view.dispatch(view.state.tr.replaceWith(0, first(ed).nodeSize, leftover));
    expect(first(ed).type.name).toBe("paragraph");
  });

  it("只替换了块内一部分、或换成了有文字的段落：不干预", () => {
    const ed = make("# 标题\n\n正文\n");
    compose(ed, 1, 2, "x");
    expect(first(ed).textContent).toBe("x题");
    const { view } = ed.editor;
    const { schema } = view.state;
    const para = schema.nodes.paragraph!.create(null, schema.text("新"));
    view.dispatch(view.state.tr.replaceWith(0, first(ed).nodeSize, para).setMeta("composition", compositionId));
    expect(first(ed).type.name).toBe("paragraph");
    expect(first(ed).textContent).toBe("新");
  });
});
