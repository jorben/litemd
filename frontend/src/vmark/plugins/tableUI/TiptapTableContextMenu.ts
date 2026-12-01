// Migrated from xiaolai/vmark@01bf9f4 src/plugins/tableUI/TiptapTableContextMenu.ts
// Copyright (c) 2026 Xiaolai Li. ISC License (see THIRD_PARTY.md).
/**
 * Tiptap Table Context Menu
 *
 * Purpose: Imperative DOM-based right-click context menu for tables in WYSIWYG mode.
 * Provides row/column add/delete, alignment, format table, per-table fit-to-width,
 * and delete table actions.
 *
 * Key decisions:
 *   - Imperative DOM rather than React to avoid re-render overhead on every table click
 *   - Uses popup host scoping so the menu positions correctly inside editor container
 *   - Click-outside and Escape dismiss the menu; actions dispatch ProseMirror transactions
 *   - Placement goes through the shared `clampMenuPosition`, bounded by the viewport
 *     and the editor's bottom edge; a menu larger than that lands on the near margin
 *
 * @coordinates-with tableActions.tiptap.ts — each menu action delegates to a table command
 * @coordinates-with tiptap.ts — mounts/destroys this menu from the table UI plugin view
 * @module plugins/tableUI/TiptapTableContextMenu
 */
import { hostSettings } from "@/plugins/shared/hostSettings";
import i18n from "@/i18n";
import type { EditorView } from "@tiptap/pm/view";
import { alignColumn, type TableAlignment, addColLeft, addColRight, addRowAbove, addRowBelow, deleteCurrentColumn, deleteCurrentRow, deleteCurrentTable, formatTable, getTableInfo, isCurrentTableFitToWidth, isCurrentTableNaturalWidth, toggleFitToWidth, toggleNaturalWidth } from "./tableActions.tiptap";
import { icons } from "@/utils/icons";
import { getPopupHostForDom, toHostCoordsForDom } from "@/plugins/shared/popupHostDom";
import { clampMenuPosition, viewportMenuBounds } from "@/utils/menuPosition";

/** Gap kept between the menu and the editor container's bottom edge (~1em). */
const EDITOR_BOTTOM_GAP = 16;

/**
 * litemd: which menu to build. "all" is the right-click menu; "row" / "col" are the short menus
 * opened from the row / column grips (tableGrips.ts), acting on the selected row / column.
 */
export type TableMenuVariant = "all" | "row" | "col";

interface MenuAction {
  label: string;
  icon: string;
  action: () => void;
  dividerAfter?: boolean;
  danger?: boolean;
}

export class TiptapTableContextMenu {
  private container: HTMLElement;
  private editorView: EditorView;
  private isVisible = false;
  private host: HTMLElement | null = null;
  /** litemd: called after the menu hides (the grips drop their pressed state). */
  onHide: (() => void) | null = null;

  constructor(view: EditorView) {
    this.editorView = view;
    this.container = this.buildContainer();
    // Container will be appended to host in show()
    document.addEventListener("mousedown", this.handleClickOutside);
    document.addEventListener("keydown", this.handleKeydown);
  }

  updateView(view: EditorView) {
    this.editorView = view;
  }

  private buildContainer(): HTMLElement {
    const container = document.createElement("div");
    container.className = "vm-menu table-context-menu";
    container.style.display = "none";
    return container;
  }

  /** litemd: true while the menu is on screen. */
  get visible(): boolean {
    return this.isVisible;
  }

  /**
   * litemd: the grip menus. GFM needs a header row, so the header row offers no "insert above" /
   * "delete row"; a delete that would leave only the header (or no column) is labelled
   * "Delete Table" — that is what deleteCurrentRow does then, and the label must not hide it.
   */
  private gripActions(variant: "row" | "col"): MenuAction[] {
    const view = this.editorView;
    const info = getTableInfo(view);
    /* v8 ignore next -- @preserve the grip sets a cell selection inside the table before opening */
    if (!info) return [];
    const deleteTable: MenuAction = { label: i18n.t("editor:tableMenu.deleteTable"), icon: icons.deleteTable, action: () => deleteCurrentTable(view), danger: true };
    if (variant === "row") {
      const header = info.rowIndex === 0;
      const actions: MenuAction[] = [];
      if (!header) actions.push({ label: i18n.t("editor:tableMenu.insertRowAbove"), icon: icons.rowAbove, action: () => addRowAbove(view) });
      actions.push({ label: i18n.t("editor:tableMenu.insertRowBelow"), icon: icons.rowBelow, action: () => addRowBelow(view), dividerAfter: true });
      actions.push(header || info.numRows <= 2 ? deleteTable : { label: i18n.t("editor:tableMenu.deleteRow"), icon: icons.deleteRow, action: () => deleteCurrentRow(view), danger: true });
      return actions;
    }
    const align = (alignment: TableAlignment) => () => alignColumn(view, alignment, false);
    return [
      { label: i18n.t("editor:tableMenu.insertColLeft"), icon: icons.colLeft, action: () => addColLeft(view) },
      { label: i18n.t("editor:tableMenu.insertColRight"), icon: icons.colRight, action: () => addColRight(view), dividerAfter: true },
      { label: i18n.t("editor:tableMenu.alignColLeft"), icon: icons.alignLeft, action: align("left") },
      { label: i18n.t("editor:tableMenu.alignColCenter"), icon: icons.alignCenter, action: align("center") },
      { label: i18n.t("editor:tableMenu.alignColRight"), icon: icons.alignRight, action: align("right"), dividerAfter: true },
      info.numCols <= 1 ? deleteTable : { label: i18n.t("editor:tableMenu.deleteCol"), icon: icons.deleteCol, action: () => deleteCurrentColumn(view), danger: true },
    ];
  }

  private buildMenu(variant: TableMenuVariant = "all"): void {
    this.container.innerHTML = "";

    if (variant !== "all") {
      this.renderActions(this.gripActions(variant));
      return;
    }

    const alignCol = (alignment: TableAlignment) => () => alignColumn(this.editorView, alignment, false);
    const alignAll = (alignment: TableAlignment) => () => alignColumn(this.editorView, alignment, true);

    const actions: MenuAction[] = [
      { label: i18n.t("editor:tableMenu.insertRowAbove"), icon: icons.rowAbove, action: () => addRowAbove(this.editorView) },
      { label: i18n.t("editor:tableMenu.insertRowBelow"), icon: icons.rowBelow, action: () => addRowBelow(this.editorView) },
      { label: i18n.t("editor:tableMenu.insertColLeft"), icon: icons.colLeft, action: () => addColLeft(this.editorView) },
      { label: i18n.t("editor:tableMenu.insertColRight"), icon: icons.colRight, action: () => addColRight(this.editorView), dividerAfter: true },
      { label: i18n.t("editor:tableMenu.deleteRow"), icon: icons.deleteRow, action: () => deleteCurrentRow(this.editorView), danger: true },
      { label: i18n.t("editor:tableMenu.deleteCol"), icon: icons.deleteCol, action: () => deleteCurrentColumn(this.editorView), danger: true },
      { label: i18n.t("editor:tableMenu.deleteTable"), icon: icons.deleteTable, action: () => deleteCurrentTable(this.editorView), danger: true, dividerAfter: true },
      { label: i18n.t("editor:tableMenu.alignColLeft"), icon: icons.alignLeft, action: alignCol("left") },
      { label: i18n.t("editor:tableMenu.alignColCenter"), icon: icons.alignCenter, action: alignCol("center") },
      { label: i18n.t("editor:tableMenu.alignColRight"), icon: icons.alignRight, action: alignCol("right"), dividerAfter: true },
      { label: i18n.t("editor:tableMenu.alignAllLeft"), icon: icons.alignAllLeft, action: alignAll("left") },
      { label: i18n.t("editor:tableMenu.alignAllCenter"), icon: icons.alignAllCenter, action: alignAll("center") },
      { label: i18n.t("editor:tableMenu.alignAllRight"), icon: icons.alignAllRight, action: alignAll("right"), dividerAfter: true },
      { label: i18n.t("editor:tableMenu.formatTable"), icon: icons.formatTable, action: () => formatTable(this.editorView) },
    ];

    // Per-table fit-to-width toggle — hidden when global toggle is ON
    const globalFit = hostSettings.tableFitToWidth();
    if (globalFit) {
      // litemd: full width is the default, so the per-table toggle switches to natural width and back.
      const isNatural = isCurrentTableNaturalWidth(this.editorView);
      actions.push({
        label: isNatural ? i18n.t("editor:tableMenu.fitToWidth") : i18n.t("editor:tableMenu.naturalWidth"),
        icon: icons.fitToWidth,
        action: () => toggleNaturalWidth(this.editorView),
      });
    } else {
      const isFit = isCurrentTableFitToWidth(this.editorView);
      actions.push({
        label: isFit ? i18n.t("editor:tableMenu.naturalWidth") : i18n.t("editor:tableMenu.fitToWidth"),
        icon: icons.fitToWidth,
        action: () => toggleFitToWidth(this.editorView),
      });
    }

    this.renderActions(actions);
  }

  private renderActions(actions: MenuAction[]): void {
    for (const item of actions) {
      const menuItem = document.createElement("button");
      menuItem.className = `table-context-menu-item${item.danger ? " table-context-menu-item-danger" : ""}`;
      menuItem.type = "button";

      const iconSpan = document.createElement("span");
      iconSpan.className = "table-context-menu-icon";
      iconSpan.innerHTML = item.icon;
      menuItem.appendChild(iconSpan);

      const labelSpan = document.createElement("span");
      labelSpan.className = "table-context-menu-label";
      labelSpan.textContent = item.label;
      menuItem.appendChild(labelSpan);

      menuItem.addEventListener("mousedown", (e) => e.preventDefault());
      menuItem.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        item.action();
        this.hide();
      });

      this.container.appendChild(menuItem);

      if (item.dividerAfter) {
        const divider = document.createElement("div");
        divider.className = "table-context-menu-divider";
        this.container.appendChild(divider);
      }
    }
  }

  show(x: number, y: number, variant: TableMenuVariant = "all") {
    this.buildMenu(variant);
    this.container.dataset.variant = variant;

    // Mount to editor container if available, otherwise document.body
    this.host = getPopupHostForDom(this.editorView.dom) ?? document.body;
    if (this.container.parentElement !== this.host) {
      this.container.style.position = this.host === document.body ? "fixed" : "absolute";
      this.host.appendChild(this.container);
    }

    this.container.style.display = "flex";

    // Convert to host-relative coordinates if mounted inside editor container
    if (this.host !== document.body) {
      const hostPos = toHostCoordsForDom(this.host, { top: y, left: x });
      this.container.style.left = `${hostPos.left}px`;
      this.container.style.top = `${hostPos.top}px`;
    } else {
      this.container.style.left = `${x}px`;
      this.container.style.top = `${y}px`;
    }

    requestAnimationFrame(() => {
      // Measured after layout, in viewport coordinates.
      const rect = this.container.getBoundingClientRect();
      const bounds = viewportMenuBounds({ width: window.innerWidth, height: window.innerHeight });

      // The menu must also clear the editor's bottom edge, with a ~1em gap.
      const editorContainer = this.editorView.dom.closest(".editor-container");
      const editorRect = editorContainer?.getBoundingClientRect();
      if (editorRect) bounds.bottom = editorRect.bottom - EDITOR_BOTTOM_GAP;

      // Anchor on the requested point, not the measured box: only the menu's
      // SIZE needs layout, and the request is what the user pointed at.
      const clamped = clampMenuPosition({ x, y }, rect, bounds);
      if (clamped.x === x && clamped.y === y) return;

      const hostPos =
        this.host && this.host !== document.body
          ? toHostCoordsForDom(this.host, { top: clamped.y, left: clamped.x })
          : { top: clamped.y, left: clamped.x };
      if (clamped.x !== x) this.container.style.left = `${hostPos.left}px`;
      if (clamped.y !== y) this.container.style.top = `${hostPos.top}px`;
    });

    this.isVisible = true;
  }

  hide() {
    const wasVisible = this.isVisible;
    this.container.style.display = "none";
    this.isVisible = false;
    this.host = null;
    if (wasVisible) this.onHide?.();
  }

  private handleClickOutside = (e: MouseEvent) => {
    if (!this.isVisible) return;
    const target = e.target as Node;
    if (!this.container.contains(target)) {
      this.hide();
    }
  };

  private handleKeydown = (e: KeyboardEvent) => {
    if (e.key === "Escape" && this.isVisible) {
      this.hide();
      if (this.editorView.dom.isConnected) {
        this.editorView.focus();
      }
    }
  };

  destroy() {
    document.removeEventListener("mousedown", this.handleClickOutside);
    document.removeEventListener("keydown", this.handleKeydown);
    this.container.remove();
  }
}

