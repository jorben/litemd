// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { WysiwygEditor } from "../../../editor/wysiwyg";
import { ColumnResizeManager } from "./columnResize";

const TABLE = "| a | b | c |\n|---|---|---|\n| 1 | 2 | 3 |\n";

let editors: WysiwygEditor[] = [];

function make(editable: boolean) {
  const el = document.createElement("div");
  document.body.appendChild(el);
  const ed = new WysiwygEditor({ element: el, text: TABLE, editable });
  editors.push(ed);
  return ed;
}

afterEach(() => {
  for (const ed of editors) ed.editor.destroy();
  editors = [];
  document.body.innerHTML = "";
  vi.useRealTimers();
});

describe("列宽拖拽手柄", () => {
  it("所见即所得：在表头单元格里加入拖拽手柄", () => {
    vi.useFakeTimers();
    const ed = make(true);
    const view = ed.editor.view;
    const manager = new ColumnResizeManager(view);
    manager.scheduleUpdate(view.dom.querySelector("table"));
    vi.advanceTimersByTime(300);
    expect(view.dom.querySelectorAll("th .table-resize-handle")).toHaveLength(2);
    manager.destroy();
  });

  // 预览时 ProseMirror 不处理 DOM 变化，加进去的手柄会一直留在 <th> 里：单元格段落不再是 :last-child，
  // 多出段落下边距，点一下表头它就变高
  it("预览（只读）：不加拖拽手柄，已有的手柄被移除", () => {
    vi.useFakeTimers();
    const ed = make(false);
    const view = ed.editor.view;
    const table = view.dom.querySelector("table")!;
    const manager = new ColumnResizeManager(view);
    manager.scheduleUpdate(table);
    vi.advanceTimersByTime(300);
    expect(view.dom.querySelector(".table-resize-handle")).toBeNull();

    const stale = document.createElement("div");
    stale.className = "table-resize-handle";
    table.querySelector("th")!.appendChild(stale);
    manager.scheduleUpdate(table);
    expect(view.dom.querySelector(".table-resize-handle")).toBeNull();
    manager.destroy();
  });
});
