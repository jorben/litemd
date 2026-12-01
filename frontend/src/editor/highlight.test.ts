// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { WysiwygEditor } from "./wysiwyg";
import { highlightInputRegex } from "./highlight";

const editors: WysiwygEditor[] = [];
afterEach(() => {
  for (const ed of editors.splice(0)) ed.editor.destroy();
  document.body.innerHTML = "";
});

function make(text: string, editable = true) {
  const el = document.createElement("div");
  document.body.appendChild(el);
  const ed = new WysiwygEditor({ element: el, text, editable });
  editors.push(ed);
  return ed;
}

describe("==高亮==（D13 修订）", () => {
  it("预览与所见即所得都渲染为 <mark>，不改动时原样写回", () => {
    const src = "这是 ==高亮== 文本，a == b 不是高亮。\n";
    for (const editable of [false, true]) {
      const ed = make(src, editable);
      const marks = ed.editor.view.dom.querySelectorAll("mark");
      expect([...marks].map((m) => m.textContent)).toEqual(["高亮"]);
      expect(ed.peek().text).toBe(src);
    }
  });

  it("toggleHighlight 加上高亮，写成 ==…==", () => {
    const ed = make("一段重点文字\n");
    const from = 1 + "一段".length;
    ed.editor.chain().setTextSelection({ from, to: from + 2 }).toggleHighlight().run();
    expect(ed.serialize()).toBe("一段==重点==文字\n");
    ed.editor.chain().setTextSelection({ from, to: from + 2 }).toggleHighlight().run();
    expect(ed.serialize()).toBe("一段重点文字\n");
  });

  it("带首尾空格的高亮写回时空格在 == 外面", () => {
    const ed = make("前后 空格 也算\n");
    const from = 1 + "前后".length;
    ed.editor.chain().setTextSelection({ from, to: from + 4 }).toggleHighlight().run();
    expect(ed.serialize()).toBe("前后 ==空格== 也算\n");
  });

  it("输入规则：==文字== 紧贴才转换，中文前后无需空格", () => {
    expect(highlightInputRegex.test("中文==重点==")).toBe(true);
    expect(highlightInputRegex.test("a ==b==")).toBe(true);
    expect(highlightInputRegex.test("a == b ==")).toBe(false);
    expect(highlightInputRegex.test("a ===b==")).toBe(false);
  });
});
