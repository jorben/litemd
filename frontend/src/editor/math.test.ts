// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { NodeSelection } from "@tiptap/pm/state";
import { WysiwygEditor } from "./wysiwyg";
import { flushInlineMathEditing } from "./extensions";
import { selectionBlockChain } from "../shell/caretFormat";
import { setSettings } from "../settings/store";

const editors: WysiwygEditor[] = [];
beforeAll(() => setSettings({ language: "zh-Hans" })); // 断言用中文文案
afterEach(() => {
  for (const ed of editors.splice(0)) ed.destroy();
  document.body.innerHTML = "";
});

function make(text: string, editable = true) {
  const el = document.createElement("div");
  document.body.appendChild(el);
  const ed = new WysiwygEditor({ element: el, text, editable });
  editors.push(ed);
  return ed;
}

const input = (ed: WysiwygEditor) => ed.editor.view.dom.querySelector<HTMLInputElement>("input.math-inline-input");
/** .editing 由装饰在 NodeView.update() 之后加上，NodeView 用 MutationObserver（微任务）看到它 */
const settle = () => new Promise<void>((r) => setTimeout(r, 0));
const click = (el: Element) => el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
const press = (el: Element, key: string) => el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
const down = (el: Element, detail = 1) =>
  el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, detail }));

describe("行内公式", () => {
  it("所见即所得中单击进入源码编辑，回车提交并写回", async () => {
    const ed = make("前 $a+b$ 后\n");
    click(ed.editor.view.dom.querySelector(".math-inline")!);
    await settle();
    const box = input(ed)!;
    expect(box).toBeTruthy();
    expect(box.value).toBe("a+b");
    box.value = "a-b";
    press(box, "Enter");
    expect(input(ed)).toBeNull();
    expect(ed.serialize()).toBe("前 $a-b$ 后\n");
  });

  it("Esc 放弃修改，文件不变", async () => {
    const src = "前 $a+b$ 后\n";
    const ed = make(src);
    click(ed.editor.view.dom.querySelector(".math-inline")!);
    await settle();
    input(ed)!.value = "zzz";
    press(input(ed)!, "Escape");
    expect(ed.serialize()).toBe(src);
  });

  it("预览（不可编辑）中单击不进入编辑", async () => {
    const ed = make("前 $a+b$ 后\n", false);
    click(ed.editor.view.dom.querySelector(".math-inline")!);
    await settle();
    expect(input(ed)).toBeNull();
  });

  it("切换模式前 flush 会把输入框里的改动写进文档", async () => {
    const ed = make("前 $a+b$ 后\n");
    click(ed.editor.view.dom.querySelector(".math-inline")!);
    await settle();
    input(ed)!.value = "x^2";
    flushInlineMathEditing();
    expect(input(ed)).toBeNull();
    expect(ed.serialize()).toBe("前 $x^2$ 后\n");
  });
});

describe("公式块", () => {
  const src = "前文\n\n$$\nx^2\n$$\n\n后文\n";
  const preview = (ed: WysiwygEditor) => ed.editor.view.dom.querySelector(".code-block-preview-only + .code-block-preview")!;

  it("所见即所得中单击预览选中整块，可删除", () => {
    const ed = make(src);
    expect(preview(ed)).toBeTruthy();
    down(preview(ed));
    const sel = ed.editor.state.selection;
    expect(sel).toBeInstanceOf(NodeSelection);
    expect((sel as NodeSelection).node.type.name).toBe("codeBlock");
    expect(selectionBlockChain(sel)).toEqual(["公式块"]);
    expect(ed.serialize()).toBe(src); // 选中不是编辑
    ed.editor.commands.deleteSelection();
    expect(ed.serialize()).toBe("前文\n\n后文\n");
  });

  it("引用里的公式块同样可选中", () => {
    const ed = make("> $$\n> x^2\n> $$\n");
    down(preview(ed));
    expect(ed.editor.state.selection).toBeInstanceOf(NodeSelection);
    expect(selectionBlockChain(ed.editor.state.selection)).toEqual(["引用", "公式块"]);
  });

  it("预览中不选中；双击的第二次按下不改选区（交给控件进入编辑）", () => {
    const ro = make(src, false);
    const before = ro.editor.state.selection;
    down(preview(ro));
    expect(ro.editor.state.selection.eq(before)).toBe(true);

    const ed = make(src);
    const sel0 = ed.editor.state.selection;
    down(preview(ed), 2);
    expect(ed.editor.state.selection.eq(sel0)).toBe(true);
  });
});
