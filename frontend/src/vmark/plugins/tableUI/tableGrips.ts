// litemd: 表格行列手柄（LiteMd 新增，不是 vmark 迁入的代码）
/**
 * Table Row / Column Grips
 *
 * Purpose: a visible entry to the row / column actions, which otherwise only the right-click
 * menu offers. While the pointer is over a cell (or, with the editor focused, the caret is in
 * one), a grip sits on the left border of that row and another on the top border of that
 * column. Clicking a grip selects the whole row / column and opens a short menu (insert,
 * delete; alignment for columns) built by TiptapTableContextMenu.
 *
 * Key decisions:
 *   - The grips live on document.body (position: fixed), never inside the ProseMirror DOM:
 *     no mutation for PM to re-parse, nothing to disturb IME composition, nothing in the
 *     serialized document. They are re-placed on every view update, scroll and resize.
 *   - Selecting the row / column first (CellSelection) shows what the action will touch, and
 *     lets the menu reuse the cursor-based commands in tableActions.tiptap.ts unchanged.
 *   - Only in an editable view (WYSIWYG); preview and read-only files get no grips.
 *
 * @coordinates-with TiptapTableContextMenu.ts — show(x, y, "row" | "col")
 * @coordinates-with tiptap.ts — created and updated by the table UI plugin view
 * @module plugins/tableUI/tableGrips
 */
import type { EditorView } from "@tiptap/pm/view";
import { CellSelection, cellAround } from "@tiptap/pm/tables";
import i18n from "@/i18n";
import type { TiptapTableContextMenu } from "./TiptapTableContextMenu";

type GripKind = "row" | "col";

/** How long the grips stay after the pointer leaves the table, so it can travel to them. */
const HOVER_GRACE_MS = 400;
/** Gap between a grip and the menu it opens. */
const MENU_GAP = 4;

const DOTS_ROW = `<svg viewBox="0 0 4 14" aria-hidden="true"><circle cx="2" cy="2" r="1.3"/><circle cx="2" cy="7" r="1.3"/><circle cx="2" cy="12" r="1.3"/></svg>`;
const DOTS_COL = `<svg viewBox="0 0 14 4" aria-hidden="true"><circle cx="2" cy="2" r="1.3"/><circle cx="7" cy="2" r="1.3"/><circle cx="12" cy="2" r="1.3"/></svg>`;

function isCell(el: Element | null): el is HTMLTableCellElement {
  return el instanceof HTMLTableCellElement;
}

export class TableGripManager {
  private view: EditorView;
  private menu: TiptapTableContextMenu;
  readonly rowGrip: HTMLButtonElement;
  readonly colGrip: HTMLButtonElement;
  /** Cell under the pointer; takes precedence over the caret's cell. */
  private hoverCell: HTMLTableCellElement | null = null;
  /** Cell the grips are currently placed on. */
  private shownCell: HTMLTableCellElement | null = null;
  /** Grip whose menu is open. */
  private pressed: GripKind | null = null;
  /** Set on mousedown when that grip's menu was open: the click then only closes it. */
  private closeOnClick = false;
  private hoverTimer: ReturnType<typeof setTimeout> | null = null;
  private frame = 0;

  constructor(view: EditorView, menu: TiptapTableContextMenu) {
    this.view = view;
    this.menu = menu;
    this.rowGrip = this.createGrip("row");
    this.colGrip = this.createGrip("col");
    menu.onHide = () => {
      this.setPressed(null);
      this.schedule();
    };

    view.dom.addEventListener("mousemove", this.onPointerMove);
    view.dom.addEventListener("mouseleave", this.onPointerLeave);
    document.addEventListener("scroll", this.schedule, { capture: true, passive: true });
    window.addEventListener("resize", this.schedule);
  }

  /** Called from the plugin view on every state update. */
  update(view: EditorView) {
    this.view = view;
    this.schedule();
  }

  private createGrip(kind: GripKind): HTMLButtonElement {
    const grip = document.createElement("button");
    grip.type = "button";
    grip.className = `table-grip table-grip-${kind}`;
    grip.tabIndex = -1; // pointer entry; keyboard users have the right-click menu key and shortcuts
    grip.setAttribute("aria-haspopup", "menu");
    grip.setAttribute("aria-expanded", "false");
    const label = i18n.t(kind === "row" ? "editor:tableMenu.rowActions" : "editor:tableMenu.colActions");
    grip.setAttribute("aria-label", label);
    grip.title = label;
    grip.innerHTML = kind === "row" ? DOTS_ROW : DOTS_COL;

    grip.addEventListener("mousedown", (e) => {
      e.preventDefault(); // keep the editor's focus and selection
      this.closeOnClick = this.menu.visible && this.pressed === kind;
    });
    grip.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (this.closeOnClick) {
        this.closeOnClick = false;
        return; // the document mousedown already closed the menu
      }
      this.open(kind);
    });
    grip.addEventListener("mouseenter", this.cancelHoverClear);
    grip.addEventListener("mouseleave", this.onPointerLeave);
    grip.addEventListener("contextmenu", (e) => e.preventDefault());

    document.body.appendChild(grip);
    return grip;
  }

  /** Select the grip's row / column, then open its menu next to the grip. */
  open(kind: GripKind): boolean {
    const cell = this.shownCell;
    if (!cell || !cell.isConnected) return false;
    if (!this.selectLine(cell, kind)) return false;

    const rect = (kind === "row" ? this.rowGrip : this.colGrip).getBoundingClientRect();
    const x = kind === "row" ? rect.right + MENU_GAP : rect.left;
    const y = kind === "row" ? rect.top : rect.bottom + MENU_GAP;
    this.menu.show(x, y, kind);
    this.setPressed(kind);
    return true;
  }

  /** Put a CellSelection over the whole row / column of `cell`. */
  private selectLine(cell: HTMLTableCellElement, kind: GripKind): boolean {
    const view = this.view;
    let inside: number;
    try {
      inside = view.posAtDOM(cell, 0);
    } catch {
      /* v8 ignore next -- @preserve the cell belongs to this view while the grips are shown */
      return false;
    }
    const $cell = cellAround(view.state.doc.resolve(inside));
    /* v8 ignore next -- @preserve a td/th always resolves inside a table cell */
    if (!$cell) return false;
    const selection = kind === "row" ? CellSelection.rowSelection($cell) : CellSelection.colSelection($cell);
    view.dispatch(view.state.tr.setSelection(selection));
    view.focus();
    return true;
  }

  private setPressed(kind: GripKind | null) {
    this.pressed = kind;
    this.rowGrip.setAttribute("aria-expanded", String(kind === "row"));
    this.colGrip.setAttribute("aria-expanded", String(kind === "col"));
  }

  private onPointerMove = (e: MouseEvent) => {
    const target = e.target instanceof Element ? e.target : null;
    const cell = target?.closest("td, th") ?? null;
    if (isCell(cell) && this.view.dom.contains(cell)) {
      this.cancelHoverClear();
      if (cell !== this.hoverCell) {
        this.hoverCell = cell;
        this.schedule();
      }
    } else if (this.hoverCell) {
      this.onPointerLeave();
    }
  };

  private onPointerLeave = () => {
    if (this.hoverTimer) return;
    this.hoverTimer = setTimeout(() => {
      this.hoverTimer = null;
      this.hoverCell = null;
      this.schedule();
    }, HOVER_GRACE_MS);
  };

  private cancelHoverClear = () => {
    if (this.hoverTimer) clearTimeout(this.hoverTimer);
    this.hoverTimer = null;
  };

  private schedule = () => {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.render();
    });
  };

  /** The caret's cell, when the editor has focus (or a grip menu is open). */
  private selectionCell(): HTMLTableCellElement | null {
    const view = this.view;
    if (!view.hasFocus() && !this.menu.visible) return null;
    const sel = view.state.selection;
    const $cell = sel instanceof CellSelection ? sel.$headCell : cellAround(sel.$head);
    if (!$cell) return null;
    const dom = view.nodeDOM($cell.pos);
    return dom instanceof Element && isCell(dom) ? dom : null;
  }

  /** Place (or hide) the grips. Exposed for tests; normally driven by schedule(). */
  render() {
    const view = this.view;
    const editable = view.editable && !(view as EditorView & { isDestroyed?: boolean }).isDestroyed;
    // An open grip menu pins the grips to their cell; otherwise follow the pointer, then the caret.
    let cell: HTMLTableCellElement | null = null;
    if (editable) {
      if (this.menu.visible && this.pressed && this.shownCell?.isConnected) cell = this.shownCell;
      else if (this.hoverCell?.isConnected && view.dom.contains(this.hoverCell)) cell = this.hoverCell;
      else cell = this.selectionCell();
    }
    this.shownCell = cell;
    if (!cell) {
      this.hide();
      return;
    }

    const row = cell.parentElement;
    const table = cell.closest("table");
    const cellRect = cell.getBoundingClientRect();
    if (!row || !table || cellRect.width === 0) {
      this.hide(); // hidden surface (source mode, split pane)
      return;
    }
    const rowRect = row.getBoundingClientRect();
    const tableRect = table.getBoundingClientRect();
    const wrapper = table.parentElement ?? table;
    const wrapRect = wrapper.getBoundingClientRect();
    const scroller = view.dom.closest(".editor-content");
    const clip = scroller ? scroller.getBoundingClientRect() : { top: -Infinity, bottom: Infinity };

    // Row grip: on the table's left border (the visible one when the table scrolls sideways).
    const rowMid = rowRect.top + rowRect.height / 2;
    this.place(this.rowGrip, Math.max(tableRect.left, wrapRect.left), rowMid, rowMid >= clip.top && rowMid <= clip.bottom);

    // Column grip: on the table's top border, centred on the column.
    const colMid = cellRect.left + cellRect.width / 2;
    const colVisible = colMid >= wrapRect.left && colMid <= wrapRect.right && tableRect.top >= clip.top && tableRect.top <= clip.bottom;
    this.place(this.colGrip, colMid, tableRect.top, colVisible);
  }

  /** Centre `grip` on (x, y). */
  private place(grip: HTMLElement, x: number, y: number, visible: boolean) {
    if (!visible) {
      delete grip.dataset.visible;
      return;
    }
    grip.dataset.visible = "";
    grip.style.left = `${Math.round(x - grip.offsetWidth / 2)}px`;
    grip.style.top = `${Math.round(y - grip.offsetHeight / 2)}px`;
  }

  private hide() {
    delete this.rowGrip.dataset.visible;
    delete this.colGrip.dataset.visible;
  }

  destroy() {
    this.cancelHoverClear();
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
    if (this.menu.onHide) this.menu.onHide = null;
    this.view.dom.removeEventListener("mousemove", this.onPointerMove);
    this.view.dom.removeEventListener("mouseleave", this.onPointerLeave);
    document.removeEventListener("scroll", this.schedule, { capture: true });
    window.removeEventListener("resize", this.schedule);
    this.rowGrip.remove();
    this.colGrip.remove();
  }
}
