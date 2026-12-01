// 所见即所得中的图片编辑浮层：双击块级或行内图片时弹出，可修改图片地址、替代文字或删除图片。
// 复用 vmark 的 .popup-container / .media-popup 样式与图标，由 doc.ts 绑定到 hostPopups.openMediaPopup。
import type { Editor } from "@tiptap/core";
import { NodeSelection, type Transaction } from "@tiptap/pm/state";
import type { MediaPopupRequest } from "@/plugins/shared/hostPopups";
import { useLinkCreatePopupStore } from "@/stores/linkCreatePopupStore";
import { useLinkPopupStore } from "@/stores/linkPopupStore";
import { isImeKeyEvent } from "@/utils/imeGuard";
import { handlePopupTabNavigation, popupIcons } from "@/utils/popupComponents";
import { detachedReferenceAttrs } from "@/utils/referenceIdentity";
import { t } from "./i18n";

type ImageNodeType = "image" | "block_image";

const UNSAFE_SRC = /^\s*(?:(?:javascript|vbscript):|data:\s*text\/html(?:[;,\s]|$))/i;

function isValidImageSrc(src: string): boolean {
  return src.length > 0 && !UNSAFE_SRC.test(src);
}

export class ImagePopup {
  private el: HTMLElement | null = null;
  private srcInput: HTMLInputElement | null = null;
  private altInput: HTMLInputElement | null = null;
  private saveBtn: HTMLButtonElement | null = null;
  private pos = -1;
  private nodeType: ImageNodeType = "image";
  private openedSrc = "";
  private openedAlt = "";
  private focusFrame: number | null = null;
  private mutating = false;

  constructor(
    private readonly editor: Editor,
    private readonly isAllowed: () => boolean = () => true,
  ) {}

  get isOpen(): boolean {
    return this.el !== null && this.el.isConnected;
  }

  open(req: MediaPopupRequest): void {
    if (!this.editor.isEditable || !this.isAllowed()) return;
    if (req.mediaNodeType !== "image" && req.mediaNodeType !== "block_image") return;
    const node = this.editor.state.doc.nodeAt(req.mediaNodePos);
    if (!node || node.type.name !== req.mediaNodeType) return;

    // 链接包裹的图片（如徽章 [![alt](img)](url)）第一下点击已打开链接浮层，双击进入图片编辑时先收起它
    if (useLinkPopupStore.getState().isOpen) useLinkPopupStore.getState().closePopup();
    if (useLinkCreatePopupStore.getState().isOpen) useLinkCreatePopupStore.getState().closePopup();

    this.pos = req.mediaNodePos;
    this.nodeType = req.mediaNodeType;
    this.openedSrc = String(node.attrs.src ?? "");
    this.openedAlt = String(node.attrs.alt ?? "");

    this.ensureDom();
    this.srcInput!.value = this.openedSrc;
    this.altInput!.value = this.openedAlt;
    this.syncSaveState();

    if (!this.el!.isConnected) {
      document.body.appendChild(this.el!);
      document.addEventListener("mousedown", this.onOutsideMousedown, true);
      document.addEventListener("keydown", this.onDocKeydown);
      this.editor.on("transaction", this.onTransaction);
    }
    this.position(req.anchorRect);

    this.cancelFocus();
    this.focusFrame = requestAnimationFrame(() => {
      this.focusFrame = null;
      if (!this.isOpen) return;
      this.srcInput?.focus();
      this.srcInput?.select();
    });
  }

  close(): void {
    this.cancelFocus();
    document.removeEventListener("mousedown", this.onOutsideMousedown, true);
    document.removeEventListener("keydown", this.onDocKeydown);
    this.editor.off("transaction", this.onTransaction);
    this.el?.remove();
  }

  destroy(): void {
    this.close();
    this.el = null;
    this.srcInput = null;
    this.altInput = null;
    this.saveBtn = null;
  }

  private cancelFocus(): void {
    if (this.focusFrame !== null) {
      cancelAnimationFrame(this.focusFrame);
      this.focusFrame = null;
    }
  }

  private syncSaveState = (): void => {
    if (!this.saveBtn || !this.srcInput) return;
    this.saveBtn.disabled = !isValidImageSrc(this.srcInput.value.trim());
  };

  private ensureDom(): void {
    if (this.el) return;
    const el = document.createElement("div");
    el.className = "popup-container media-popup lm-img-popup";
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-label", t("编辑图片"));
    el.addEventListener("keydown", this.onContainerKeydown);

    const row1 = document.createElement("div");
    row1.className = "media-popup-row";

    const srcInput = document.createElement("input");
    srcInput.type = "text";
    srcInput.className = "media-popup-src";
    srcInput.placeholder = t("图片地址");
    srcInput.setAttribute("aria-label", t("图片地址"));
    srcInput.autocomplete = "off";
    srcInput.autocapitalize = "off";
    srcInput.spellcheck = false;
    srcInput.setAttribute("autocorrect", "off");
    srcInput.addEventListener("input", this.syncSaveState);
    srcInput.addEventListener("keydown", this.onInputKeydown);

    const saveBtn = document.createElement("button");
    saveBtn.type = "button";
    saveBtn.className = "popup-icon-btn popup-icon-btn--primary lm-img-save";
    saveBtn.title = t("应用");
    saveBtn.setAttribute("aria-label", t("应用"));
    saveBtn.innerHTML = popupIcons.save;
    saveBtn.addEventListener("click", this.save);

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "popup-icon-btn popup-icon-btn--danger lm-img-delete";
    delBtn.title = t("删除");
    delBtn.setAttribute("aria-label", t("删除"));
    delBtn.innerHTML = popupIcons.delete;
    delBtn.addEventListener("click", this.remove);

    row1.append(srcInput, saveBtn, delBtn);

    const row2 = document.createElement("div");
    row2.className = "media-popup-row";

    const altInput = document.createElement("input");
    altInput.type = "text";
    altInput.className = "media-popup-alt";
    altInput.placeholder = t("替代文字");
    altInput.setAttribute("aria-label", t("替代文字"));
    altInput.autocomplete = "off";
    altInput.addEventListener("keydown", this.onInputKeydown);

    row2.append(altInput);
    el.append(row1, row2);

    this.el = el;
    this.srcInput = srcInput;
    this.altInput = altInput;
    this.saveBtn = saveBtn;
  }

  private position(anchor: MediaPopupRequest["anchorRect"]): void {
    const el = this.el!;
    const w = el.offsetWidth || 320;
    const h = el.offsetHeight || 72;
    const gap = 8;
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, (anchor.left + anchor.right) / 2 - w / 2));
    const below = anchor.bottom + gap;
    const above = anchor.top - h - gap;
    const top =
      below + h <= window.innerHeight - 8
        ? below
        : above >= 8
          ? above
          : Math.max(8, window.innerHeight - h - 8);
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
  }

  private intactNode() {
    const node = this.editor.state.doc.nodeAt(this.pos);
    if (!node || node.type.name !== this.nodeType) return null;
    if (String(node.attrs.src ?? "") !== this.openedSrc) return null;
    return node;
  }

  private onContainerKeydown = (e: KeyboardEvent) => {
    if (isImeKeyEvent(e)) return;
    if (this.el) handlePopupTabNavigation(e, this.el);
  };

  private onInputKeydown = (e: KeyboardEvent) => {
    if (isImeKeyEvent(e)) return;
    if (e.key === "Enter") {
      e.preventDefault();
      this.save();
    }
  };

  private onDocKeydown = (e: KeyboardEvent) => {
    if (isImeKeyEvent(e)) return;
    if (e.key === "Escape") {
      e.preventDefault();
      this.close();
      this.editor.commands.focus();
    }
  };

  private onOutsideMousedown = (e: MouseEvent) => {
    if (!this.el || this.el.contains(e.target as Node)) return;
    this.close();
  };

  private onTransaction = ({ transaction }: { transaction: Transaction }) => {
    if (!this.mutating && transaction.docChanged) this.close();
  };

  private save = () => {
    const src = this.srcInput!.value.trim();
    if (!isValidImageSrc(src)) {
      this.srcInput?.focus();
      return;
    }
    const node = this.intactNode();
    if (node) {
      const alt = this.altInput!.value;
      if (src !== this.openedSrc || alt !== this.openedAlt) {
        const attrs = {
          ...node.attrs,
          src,
          alt,
          // 改了目标地址后脱离原有引用定义，否则写回时仍输出 ![alt][id] 指向旧地址
          ...(src !== this.openedSrc ? detachedReferenceAttrs() : {}),
        };
        const tr = this.editor.state.tr.setNodeMarkup(this.pos, undefined, attrs);
        try {
          tr.setSelection(NodeSelection.create(tr.doc, this.pos));
        } catch {
          // 忽略选区恢复失败
        }
        this.mutating = true;
        try {
          this.editor.view.dispatch(tr.scrollIntoView());
        } finally {
          this.mutating = false;
        }
      }
    }
    this.close();
    this.editor.commands.focus();
  };

  private remove = () => {
    const node = this.intactNode();
    if (node) {
      const tr = this.editor.state.tr.delete(this.pos, this.pos + node.nodeSize).scrollIntoView();
      this.mutating = true;
      try {
        this.editor.view.dispatch(tr);
      } finally {
        this.mutating = false;
      }
    }
    this.close();
    this.editor.commands.focus();
  };
}
