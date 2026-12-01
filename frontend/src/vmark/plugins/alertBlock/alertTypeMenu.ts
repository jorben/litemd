// LiteMd extension: imperative dropdown menu for switching an alertBlock's type in WYSIWYG mode.
/**
 * Alert Type Switcher Menu
 *
 * Purpose: Floating menu anchored to `.alert-title` when clicked in editable WYSIWYG mode,
 * allowing users to switch an alert block between NOTE, TIP, IMPORTANT, WARNING, and CAUTION.
 *
 * Key decisions:
 *   - Mounted on document.body with `data-export-skip="true"` so it never pollutes ProseMirror DOM
 *     or exported HTML.
 *   - Completely disabled in Preview / read-only mode (`!view.editable`).
 *   - Supports click-outside, scroll-dismiss, Escape, and Up/Down/Enter keyboard navigation.
 *
 * @coordinates-with plugins/alertBlock/tiptap.ts — opens/hides this menu on title click
 * @coordinates-with plugins/alertBlock/alert-block.css — menu and icon styling
 * @module plugins/alertBlock/alertTypeMenu
 */

import type { EditorView } from "@tiptap/pm/view";
import type { AlertType } from "./tiptap";

const VIEWPORT_MARGIN = 8;
const ANCHOR_GAP = 4;

export interface AlertTypeMenuAnchor {
  titleEl: HTMLElement;
  currentType: AlertType;
  onSelect: (nextType: AlertType) => void;
}

export class AlertTypeMenu {
  private readonly container: HTMLDivElement;
  private readonly types: readonly AlertType[];
  private view: EditorView;
  private activeAnchorEl: HTMLElement | null = null;
  private activeCallback: ((nextType: AlertType) => void) | null = null;
  private visible = false;
  private focusedIndex = 0;

  constructor(view: EditorView, types: readonly AlertType[]) {
    this.view = view;
    this.types = types;
    this.container = document.createElement("div");
    this.container.className = "alert-type-menu";
    this.container.setAttribute("role", "menu");
    this.container.setAttribute("data-export-skip", "true");
    this.container.style.display = "none";

    document.addEventListener("mousedown", this.handlePointerDown, true);
    document.addEventListener("keydown", this.handleKeyDown, true);
    window.addEventListener("scroll", this.handleScroll, true);
    window.addEventListener("resize", this.handleScroll);
  }

  updateView(view: EditorView): void {
    this.view = view;
    if (!view.editable && this.visible) {
      this.hide();
    }
  }

  isOpenFor(titleEl: HTMLElement): boolean {
    return this.visible && this.activeAnchorEl === titleEl;
  }

  show({ titleEl, currentType, onSelect }: AlertTypeMenuAnchor): void {
    if (!this.view.editable) return;

    this.activeAnchorEl = titleEl;
    this.activeCallback = onSelect;
    this.focusedIndex = Math.max(0, this.types.indexOf(currentType));
    this.renderItems(currentType);

    if (!this.container.parentElement) {
      document.body.appendChild(this.container);
    }

    this.container.style.display = "flex";
    this.visible = true;
    this.positionAt(titleEl);
  }

  hide(): void {
    if (!this.visible) return;
    this.visible = false;
    this.activeAnchorEl = null;
    this.activeCallback = null;
    this.container.style.display = "none";
  }

  destroy(): void {
    this.hide();
    document.removeEventListener("mousedown", this.handlePointerDown, true);
    document.removeEventListener("keydown", this.handleKeyDown, true);
    window.removeEventListener("scroll", this.handleScroll, true);
    window.removeEventListener("resize", this.handleScroll);
    this.container.remove();
  }

  private renderItems(currentType: AlertType): void {
    this.container.innerHTML = "";

    this.types.forEach((type, index) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `alert-type-menu-item alert-type-option-${type.toLowerCase()}`;
      btn.setAttribute("role", "menuitemradio");
      btn.setAttribute("aria-checked", String(type === currentType));
      btn.dataset.alertType = type;
      if (type === currentType) btn.classList.add("is-active");
      if (index === this.focusedIndex) btn.classList.add("is-focused");

      const icon = document.createElement("span");
      icon.className = "alert-type-menu-icon";
      icon.setAttribute("aria-hidden", "true");
      btn.appendChild(icon);

      const label = document.createElement("span");
      label.className = "alert-type-menu-label";
      label.textContent = type;
      btn.appendChild(label);

      const check = document.createElement("span");
      check.className = "alert-type-menu-check";
      check.setAttribute("aria-hidden", "true");
      check.textContent = type === currentType ? "✓" : "";
      btn.appendChild(check);

      btn.addEventListener("mousedown", (e) => {
        e.preventDefault();
      });
      btn.addEventListener("mouseenter", () => {
        this.setFocusedIndex(index);
      });
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.select(type);
      });

      this.container.appendChild(btn);
    });
  }

  private positionAt(titleEl: HTMLElement): void {
    const rect = titleEl.getBoundingClientRect();
    const menuWidth = this.container.offsetWidth || 156;
    const menuHeight = this.container.offsetHeight || 180;
    const vw = window.innerWidth || 1024;
    const vh = window.innerHeight || 768;

    const left = Math.max(
      VIEWPORT_MARGIN,
      Math.min(vw - menuWidth - VIEWPORT_MARGIN, rect.left),
    );
    const fitsBelow = rect.bottom + ANCHOR_GAP + menuHeight <= vh - VIEWPORT_MARGIN;
    const top = fitsBelow
      ? rect.bottom + ANCHOR_GAP
      : Math.max(VIEWPORT_MARGIN, rect.top - ANCHOR_GAP - menuHeight);

    this.container.style.left = `${Math.round(left)}px`;
    this.container.style.top = `${Math.round(top)}px`;
  }

  private select(type: AlertType): void {
    const cb = this.activeCallback;
    this.hide();
    cb?.(type);
    this.view.focus();
  }

  private setFocusedIndex(index: number): void {
    this.focusedIndex = (index + this.types.length) % this.types.length;
    const items = this.container.querySelectorAll<HTMLButtonElement>(".alert-type-menu-item");
    items.forEach((el, i) => el.classList.toggle("is-focused", i === this.focusedIndex));
  }

  private handlePointerDown = (e: MouseEvent): void => {
    if (!this.visible) return;
    const target = e.target;
    if (!(target instanceof Node)) return;
    if (this.container.contains(target)) return;
    if (this.activeAnchorEl?.contains(target)) return;
    this.hide();
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (!this.visible) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      this.hide();
      this.view.focus();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      e.stopPropagation();
      this.setFocusedIndex(this.focusedIndex + 1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      e.stopPropagation();
      this.setFocusedIndex(this.focusedIndex - 1);
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      e.stopPropagation();
      const chosen = this.types[this.focusedIndex];
      if (chosen) this.select(chosen);
    }
  };

  private handleScroll = (): void => {
    if (this.visible) this.hide();
  };
}
