// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CellSelection } from "@tiptap/pm/tables";
import i18n from "@/i18n";
import { bindHostSettings, resetHostSettings } from "@/plugins/shared/hostSettings";
import { WysiwygEditor } from "../../../editor/wysiwyg";

const TABLE = "| a | b | c |\n|---|---|---|\n| 1 | 2 | 3 |\n| 4 | 5 | 6 |\n";

let editors: WysiwygEditor[] = [];

function make(text: string, editable = true) {
  const el = document.createElement("div");
  document.body.appendChild(el);
  const ed = new WysiwygEditor({ element: el, text, editable });
  editors.push(ed);
  return ed;
}

const grip = (kind: "row" | "col") => document.querySelector<HTMLButtonElement>(`.table-grip-${kind}`)!;
const shown = (kind: "row" | "col") => grip(kind).hasAttribute("data-visible");
const menuLabels = () =>
  Array.from(document.querySelectorAll<HTMLElement>(".table-context-menu .table-context-menu-label")).map((s) => s.textContent);
const t = (key: string) => i18n.t(`editor:tableMenu.${key}`);

function cell(ed: WysiwygEditor, row: number, col: number): HTMLTableCellElement {
  return ed.editor.view.dom.querySelectorAll("tr")[row].querySelectorAll<HTMLTableCellElement>("th, td")[col];
}
function hover(target: Element) {
  target.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
}
function clickMenu(label: string) {
  const item = Array.from(document.querySelectorAll<HTMLElement>(".table-context-menu-item")).find((b) => b.textContent === label);
  expect(item, label).toBeTruthy();
  item!.click();
}
function rows(ed: WysiwygEditor) {
  const table = ed.doc.firstChild!;
  const out: string[][] = [];
  table.forEach((r) => {
    const cells: string[] = [];
    r.forEach((c) => cells.push(c.textContent));
    out.push(cells);
  });
  return out;
}

beforeEach(() => {
  // 同步执行手柄的重新定位；jsdom 没有布局，给元素一个非零矩形
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    cb(0);
    return 0; // 同步执行时句柄须为 0：调度器以非零句柄表示「已排队」
  });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
    x: 10, y: 10, left: 10, top: 10, right: 110, bottom: 40, width: 100, height: 30, toJSON: () => ({}),
  } as DOMRect);
});

afterEach(() => {
  for (const ed of editors) ed.editor.destroy();
  editors = [];
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resetHostSettings();
});

describe("表格行列手柄", () => {
  it("悬停单元格显示行、列手柄；手柄不在编辑器 DOM 里，文档不变", () => {
    const ed = make(TABLE);
    expect(shown("row")).toBe(false);
    hover(cell(ed, 1, 1));
    expect(shown("row")).toBe(true);
    expect(shown("col")).toBe(true);
    expect(ed.editor.view.dom.querySelector(".table-grip")).toBeNull();
    expect(ed.peek()).toMatchObject({ text: TABLE, mode: "unchanged" });
  });

  it("只读（预览）时不显示手柄", () => {
    const ed = make(TABLE, false);
    hover(cell(ed, 1, 1));
    expect(shown("row")).toBe(false);
    expect(shown("col")).toBe(false);
  });

  it("点行手柄：选中整行，菜单为上方插入、下方插入、删除行", () => {
    const ed = make(TABLE);
    hover(cell(ed, 1, 0));
    grip("row").click();
    const sel = ed.editor.state.selection;
    expect(sel).toBeInstanceOf(CellSelection);
    expect((sel as CellSelection).isRowSelection()).toBe(true);
    expect(grip("row").getAttribute("aria-expanded")).toBe("true");
    expect(menuLabels()).toEqual([t("insertRowAbove"), t("insertRowBelow"), t("deleteRow")]);
  });

  it("行菜单：在上方插入行、删除行作用于手柄所在行", () => {
    const ed = make(TABLE);
    hover(cell(ed, 2, 0));
    grip("row").click();
    clickMenu(t("insertRowAbove"));
    expect(rows(ed)).toEqual([["a", "b", "c"], ["1", "2", "3"], ["", "", ""], ["4", "5", "6"]]);

    hover(cell(ed, 1, 0));
    grip("row").click();
    clickMenu(t("deleteRow"));
    expect(rows(ed)).toEqual([["a", "b", "c"], ["", "", ""], ["4", "5", "6"]]);
    expect(grip("row").getAttribute("aria-expanded")).toBe("false");
  });

  it("表头行：不能在上方插入、不能删除行，只提供删除表格", () => {
    const ed = make(TABLE);
    hover(cell(ed, 0, 1));
    grip("row").click();
    expect(menuLabels()).toEqual([t("insertRowBelow"), t("deleteTable")]);
    clickMenu(t("insertRowBelow"));
    expect(rows(ed)).toEqual([["a", "b", "c"], ["", "", ""], ["1", "2", "3"], ["4", "5", "6"]]);
  });

  it("只剩一行数据时，删除写作「删除表格」，点后整张表删除", () => {
    const ed = make("| a | b |\n|---|---|\n| 1 | 2 |\n\n段落。\n");
    hover(cell(ed, 1, 0));
    grip("row").click();
    expect(menuLabels()).toEqual([t("insertRowAbove"), t("insertRowBelow"), t("deleteTable")]);
    clickMenu(t("deleteTable"));
    expect(ed.serialize()).toBe("段落。\n");
  });

  it("点列手柄：选中整列；左右插入、删除列作用于手柄所在列，Markdown 正确", () => {
    const ed = make(TABLE);
    hover(cell(ed, 2, 1));
    grip("col").click();
    const sel = ed.editor.state.selection as CellSelection;
    expect(sel.isColSelection()).toBe(true);
    expect(menuLabels()).toEqual([
      t("insertColLeft"), t("insertColRight"), t("alignColLeft"), t("alignColCenter"), t("alignColRight"), t("deleteCol"),
    ]);
    clickMenu(t("insertColRight"));
    expect(rows(ed)).toEqual([["a", "b", "", "c"], ["1", "2", "", "3"], ["4", "5", "", "6"]]);

    hover(cell(ed, 1, 0));
    grip("col").click();
    clickMenu(t("deleteCol"));
    expect(rows(ed)).toEqual([["b", "", "c"], ["2", "", "3"], ["5", "", "6"]]);
    const md = ed.serialize();
    expect(md.split("\n").filter(Boolean)).toHaveLength(4);
    expect(md).toMatch(/^\| b \|/);
  });

  it("只有一列时，列菜单的删除写作「删除表格」", () => {
    const ed = make("| a |\n|---|\n| 1 |\n");
    hover(cell(ed, 1, 0));
    grip("col").click();
    expect(menuLabels().at(-1)).toBe(t("deleteTable"));
  });

  it("菜单打开时再点同一手柄：只关闭菜单", () => {
    const ed = make(TABLE);
    hover(cell(ed, 1, 1));
    const g = grip("row");
    g.click();
    const menu = document.querySelector<HTMLElement>(".table-context-menu")!;
    expect(menu.style.display).toBe("flex");
    g.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    g.click();
    expect(menu.style.display).toBe("none");
    expect(g.getAttribute("aria-expanded")).toBe("false");
  });

  it("右键菜单不受影响：仍是完整菜单", () => {
    const ed = make(TABLE);
    const view = ed.editor.view;
    ed.editor.commands.setTextSelection(view.posAtDOM(cell(ed, 1, 1), 0));
    cell(ed, 1, 1).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
    return new Promise<void>((resolve) => queueMicrotask(() => {
      // 插件状态里的菜单引用在微任务后登记；再右键一次
      cell(ed, 1, 1).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
      expect(menuLabels()).toContain(t("formatTable"));
      expect(menuLabels()).toContain(t("insertRowAbove"));
      resolve();
    }));
  });
});

/** 右键单元格，打开完整的表格菜单（菜单引用在插件视图创建后的微任务里登记）。 */
async function rightClick(ed: WysiwygEditor, row: number, col: number) {
  const view = ed.editor.view;
  ed.editor.commands.setTextSelection(view.posAtDOM(cell(ed, row, col), 0));
  await Promise.resolve();
  cell(ed, row, col).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
}

describe("表格宽度：默认全宽，右键菜单单表切换", () => {
  it("外壳默认全宽：菜单提供「自然宽度」，点后切换，再次打开显示「适应宽度」，文档不变", async () => {
    bindHostSettings({ tableFitToWidth: () => true });
    const ed = make(TABLE);
    const wrapper = ed.editor.view.dom.querySelector<HTMLElement>(".table-scroll-wrapper")!;
    await rightClick(ed, 1, 1);
    expect(menuLabels()).toContain(t("naturalWidth"));
    expect(menuLabels()).not.toContain(t("fitToWidth"));
    clickMenu(t("naturalWidth"));
    expect(wrapper.classList.contains("table-natural-width")).toBe(true);

    await rightClick(ed, 1, 1);
    expect(menuLabels()).toContain(t("fitToWidth"));
    clickMenu(t("fitToWidth"));
    expect(wrapper.classList.contains("table-natural-width")).toBe(false);
    expect(ed.peek()).toMatchObject({ text: TABLE, mode: "unchanged" });
  });

  it("未绑定（vmark 默认按内容宽度）：仍是原来的「适应宽度」开关", async () => {
    const ed = make(TABLE);
    await rightClick(ed, 1, 1);
    expect(menuLabels()).toContain(t("fitToWidth"));
    clickMenu(t("fitToWidth"));
    expect(ed.editor.view.dom.querySelector(".table-scroll-wrapper")!.classList.contains("table-fit-to-width")).toBe(true);
  });
});
