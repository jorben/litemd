// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { bindHostPopups, resetHostPopups } from "@/plugins/shared/hostPopups";
import { useLinkPopupStore } from "@/stores/linkPopupStore";
import { WysiwygEditor } from "../editor/wysiwyg";
import { setSettings } from "../settings/store";
import { ImagePopup } from "./imagePopup";

const editors: WysiwygEditor[] = [];
const popups: ImagePopup[] = [];

beforeAll(() => setSettings({ language: "zh-Hans" }));

afterEach(() => {
  for (const p of popups.splice(0)) p.destroy();
  for (const ed of editors.splice(0)) ed.editor.destroy();
  useLinkPopupStore.getState().closePopup();
  resetHostPopups();
  document.body.innerHTML = "";
});

function setup(text: string, opts: { editable?: boolean; onUserEdit?: () => void; isAllowed?: () => boolean } = {}) {
  const el = document.createElement("div");
  document.body.appendChild(el);
  const ed = new WysiwygEditor({
    element: el,
    text,
    editable: opts.editable ?? true,
    ...(opts.onUserEdit ? { onUserEdit: opts.onUserEdit } : {}),
  });
  editors.push(ed);
  const popup = new ImagePopup(ed.editor, opts.isAllowed);
  popups.push(popup);
  bindHostPopups({ openMediaPopup: (req) => popup.open(req) });
  return { ed, popup, el };
}

function dblclick(target: Element) {
  target.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
}

describe("ImagePopup 图片编辑浮层", () => {
  it("双击块级图片弹出浮层，修改地址与替代文字并回车保存，且可撤销", () => {
    const orig = "前文。\n\n![旧说明](a.png)\n\n后文。\n";
    const { ed, popup, el } = setup(orig);
    const fig = el.querySelector("figure.block-image")!;
    dblclick(fig);
    expect(popup.isOpen).toBe(true);

    const src = document.querySelector<HTMLInputElement>(".lm-img-popup .media-popup-src")!;
    const alt = document.querySelector<HTMLInputElement>(".lm-img-popup .media-popup-alt")!;
    expect(src.value).toBe("a.png");
    expect(alt.value).toBe("旧说明");

    src.value = "  b.png  ";
    src.dispatchEvent(new Event("input"));
    alt.value = "新说明";
    alt.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));

    expect(popup.isOpen).toBe(false);
    expect(ed.peek().text).toBe("前文。\n\n![新说明](b.png)\n\n后文。\n");
    ed.editor.commands.undo();
    expect(ed.peek().text).toBe(orig);
  });

  it("双击行内图片弹出浮层，自动收起已打开的链接浮层，点删除按钮移除图片", () => {
    const { ed, popup, el } = setup("一段 [![小图](icon.png)](https://example.com) 文字。\n");
    useLinkPopupStore.getState().openPopup({
      href: "https://example.com",
      linkFrom: 4,
      linkTo: 5,
      anchorRect: { top: 0, left: 0, bottom: 10, right: 10 },
    });
    expect(useLinkPopupStore.getState().isOpen).toBe(true);

    const img = el.querySelector("img.inline-image")!;
    dblclick(img);
    expect(popup.isOpen).toBe(true);
    expect(useLinkPopupStore.getState().isOpen).toBe(false);

    document.querySelector<HTMLButtonElement>(".lm-img-popup .lm-img-delete")!.click();
    expect(popup.isOpen).toBe(false);
    expect(ed.serialize()).toBe("一段  文字。\n");
  });

  it("引用式图片：只改替代文字保留引用，改地址后脱离引用定义", () => {
    const src = "![旧][logo]\n\n[logo]: old.png\n";
    const { ed, el } = setup(src);
    dblclick(el.querySelector("figure.block-image")!);
    const alt = document.querySelector<HTMLInputElement>(".lm-img-popup .media-popup-alt")!;
    alt.value = "新";
    document.querySelector<HTMLButtonElement>(".lm-img-popup .lm-img-save")!.click();
    expect(ed.serialize()).toBe("![新][logo]\n\n[logo]: old.png\n");

    dblclick(el.querySelector("figure.block-image")!);
    const srcInput = document.querySelector<HTMLInputElement>(".lm-img-popup .media-popup-src")!;
    srcInput.value = "new.png";
    srcInput.dispatchEvent(new Event("input"));
    document.querySelector<HTMLButtonElement>(".lm-img-popup .lm-img-save")!.click();
    expect(ed.serialize()).toBe("![新](new.png)\n\n[logo]: old.png\n");
  });

  it("空地址或危险协议禁用应用按钮且回车不写入文档", () => {
    let edits = 0;
    const { ed, popup, el } = setup("![图](a.png)\n", { onUserEdit: () => edits++ });
    dblclick(el.querySelector("figure.block-image")!);

    const src = document.querySelector<HTMLInputElement>(".lm-img-popup .media-popup-src")!;
    const saveBtn = document.querySelector<HTMLButtonElement>(".lm-img-popup .lm-img-save")!;

    for (const bad of ["   ", "javascript:alert(1)", "vbscript:msgbox(1)", "data:text/html,<script>", "data:text/html;base64,AA"]) {
      src.value = bad;
      src.dispatchEvent(new Event("input"));
      expect(saveBtn.disabled).toBe(true);
      src.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      expect(popup.isOpen).toBe(true);
      expect(edits).toBe(0);
    }
    for (const good of ["javascript-logo.png", "data:image/png;base64,AA"]) {
      src.value = good;
      src.dispatchEvent(new Event("input"));
      expect(saveBtn.disabled).toBe(false);
    }
    popup.close();
    expect(ed.serialize()).toBe("![图](a.png)\n");
  });

  it("未修改直接保存不触发编辑，焦点在按钮上按 Escape 或点外部均可关闭", () => {
    let edits = 0;
    const { popup, el } = setup("![图](a.png)\n", { onUserEdit: () => edits++ });
    const fig = el.querySelector("figure.block-image")!;

    dblclick(fig);
    document.querySelector<HTMLButtonElement>(".lm-img-popup .lm-img-save")!.click();
    expect(popup.isOpen).toBe(false);
    expect(edits).toBe(0);

    dblclick(fig);
    const delBtn = document.querySelector<HTMLButtonElement>(".lm-img-popup .lm-img-delete")!;
    delBtn.focus();
    delBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(popup.isOpen).toBe(false);
    expect(edits).toBe(0);

    dblclick(fig);
    expect(popup.isOpen).toBe(true);
    document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(popup.isOpen).toBe(false);
  });

  it("预览模式或 isAllowed 返回 false 时不弹出浮层", () => {
    const { popup: p1, el: el1 } = setup("![图](a.png)\n", { editable: false });
    dblclick(el1.querySelector("figure.block-image")!);
    expect(p1.isOpen).toBe(false);

    const { popup: p2, el: el2 } = setup("![图](a.png)\n", { editable: true, isAllowed: () => false });
    dblclick(el2.querySelector("figure.block-image")!);
    expect(p2.isOpen).toBe(false);
  });

  it("浮层打开期间外部重载文档时自动关闭，不残留脏浮层也不覆盖新内容", () => {
    const { ed, popup, el } = setup("![图](a.png)\n");
    dblclick(el.querySelector("figure.block-image")!);
    expect(popup.isOpen).toBe(true);

    ed.load("换成普通段落。\n");
    expect(popup.isOpen).toBe(false);
    expect(ed.serialize()).toBe("换成普通段落。\n");
  });
});
