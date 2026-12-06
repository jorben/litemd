// Migrated from xiaolai/vmark@01bf9f4 src/plugins/alertBlock/tiptap.ts
// Copyright (c) 2026 Xiaolai Li. ISC License (see THIRD_PARTY.md).
/**
 * Alert Block Tiptap Node
 *
 * Purpose: Defines the alertBlock node type for GitHub-style alert/admonition blocks
 * (NOTE, TIP, IMPORTANT, WARNING, CAUTION) in WYSIWYG mode.
 *
 * Key decisions:
 *   - alertType attribute is validated/normalized on both parse and render to prevent
 *     invalid values from persisting (e.g., from manual HTML edits or corrupted paste)
 *   - A SELECTION is wrapped: the whole top-level blocks it spans become the
 *     alert's content. Only an empty selection inserts a blank alert after the
 *     current position. Ignoring the selection made this button mean one thing
 *     in WYSIWYG and another in Source mode.
 *
 * @coordinates-with shared/wrapBlocks.ts — how far the wrap reaches
 * @coordinates-with codemirror/sourceAlertDecoration.ts — Source mode alert rendering
 * @coordinates-with shared/sourceLineAttr.ts — source line tracking for cursor sync
 * @coordinates-with shared/blockInsertPos.ts — depth-aware insert position
 * @module plugins/alertBlock/tiptap
 */

import { Node } from "@tiptap/core";
import type { DOMOutputSpec } from "@tiptap/pm/model";
import type { EditorState } from "@tiptap/pm/state";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import type { Content } from "mdast";
import { parseInlineMarkdown } from "@/utils/markdownPipeline/inlineParser";
import { aliasFor } from "@/utils/markdownPipeline/plugins/containerAlert";
import { blockInsertPos } from "../shared/blockInsertPos";
import { wrapSpannedBlocks } from "../shared/wrapBlocks";
import { sourceLineAttr } from "../shared/sourceLineAttr";
import { AlertTypeMenu } from "./alertTypeMenu";
import "./alert-block.css";

const alertTypeMenuPluginKey = new PluginKey("alertTypeMenu");

/** All valid GitHub-style alert block types. */
export const ALERT_TYPES = ["NOTE", "TIP", "IMPORTANT", "WARNING", "CAUTION"] as const;
/** Union type of valid alert block type strings. */
export type AlertType = (typeof ALERT_TYPES)[number];
/** Default alert type used when creating new alert blocks. */
export const DEFAULT_ALERT_TYPE: AlertType = "NOTE";

/**
 * Validate and normalize an alertType value.
 * Returns a valid AlertType or the default if invalid.
 */
function normalizeAlertType(value: unknown): AlertType {
  /* v8 ignore next -- @preserve non-string input path: tests only pass string values */
  if (typeof value !== "string") return DEFAULT_ALERT_TYPE;
  const upper = value.toUpperCase();
  return ALERT_TYPES.includes(upper as AlertType) ? (upper as AlertType) : DEFAULT_ALERT_TYPE;
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    alertBlock: {
      insertAlertBlock: (alertType?: AlertType) => ReturnType;
      setAlertType: (alertType: AlertType) => ReturnType;
    };
  }
}

function findAlertBlockPos(view: EditorView, blockEl: HTMLElement): number | null {
  let pos: number;
  try {
    const contentEl = blockEl.querySelector<HTMLElement>(".alert-content");
    pos = view.posAtDOM(contentEl ?? blockEl, 0);
  } catch {
    return null;
  }
  const { doc } = view.state;
  const direct = doc.nodeAt(pos);
  if (direct?.type.name === "alertBlock" && view.nodeDOM(pos) === blockEl) {
    return pos;
  }
  const $pos = doc.resolve(Math.min(pos, doc.content.size));
  for (let d = $pos.depth; d >= 1; d--) {
    const node = $pos.node(d);
    if (node.type.name === "alertBlock") {
      const nodePos = $pos.before(d);
      if (view.nodeDOM(nodePos) === blockEl) return nodePos;
    }
  }
  for (let d = $pos.depth; d >= 1; d--) {
    if ($pos.node(d).type.name === "alertBlock") return $pos.before(d);
  }
  return null;
}

function createAlertBlockNode(state: EditorState, alertType: AlertType) {
  const nodeType = state.schema.nodes.alertBlock;
  const paragraphType = state.schema.nodes.paragraph;
  if (!nodeType || !paragraphType) return null;
  return nodeType.create({ alertType }, [paragraphType.create()]);
}

function normalizeAlertStyle(value: unknown): "container" | null {
  return value === "container" ? "container" : null;
}

function normalizeAlertTitle(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeFenceLength(value: unknown): number | null {
  const num = typeof value === "number" ? value : typeof value === "string" ? Number.parseInt(value, 10) : NaN;
  return Number.isInteger(num) && num > 3 ? num : null;
}

type DomSpecChild = string | DOMOutputSpec;

/** Convert parsed inline MDAST nodes for a custom container title into safe DOMOutputSpecs. */
function inlineMdastToDomSpecs(nodes: readonly Content[]): DomSpecChild[] {
  const out: DomSpecChild[] = [];
  for (const node of nodes) {
    switch (node.type) {
      case "text":
        if (node.value) out.push(node.value);
        break;
      case "inlineCode":
        out.push(["code", {}, node.value]);
        break;
      case "strong":
        out.push(["strong", {}, ...inlineMdastToDomSpecs(node.children as Content[])]);
        break;
      case "emphasis":
        out.push(["em", {}, ...inlineMdastToDomSpecs(node.children as Content[])]);
        break;
      case "delete":
        out.push(["s", {}, ...inlineMdastToDomSpecs(node.children as Content[])]);
        break;
      default:
        if ("children" in node && Array.isArray(node.children)) {
          out.push(...inlineMdastToDomSpecs(node.children as Content[]));
        } else if ("value" in node && typeof node.value === "string") {
          out.push(node.value);
        }
        break;
    }
  }
  return out;
}

/** Default title text: the alias keyword (`::: info` → INFO) when it still names the type. */
function renderAlertTitleContent(alertType: AlertType, title: string | null, keyword?: string): DomSpecChild {
  if (!title) return keyword ? keyword.toUpperCase() : alertType;
  const specs = inlineMdastToDomSpecs(parseInlineMarkdown(title));
  return ["span", { class: "alert-title-text" }, ...(specs.length > 0 ? specs : [title])];
}

export const alertBlockExtension = Node.create({
  name: "alertBlock",
  group: "block",
  content: "block+",
  defining: true,

  addAttributes() {
    return {
      ...sourceLineAttr,
      alertType: {
        default: DEFAULT_ALERT_TYPE,
        parseHTML: (element) => {
          const value = (element as HTMLElement).getAttribute("data-alert-type");
          return normalizeAlertType(value);
        },
        renderHTML: (attributes) => {
          return { "data-alert-type": normalizeAlertType(attributes.alertType) };
        },
      },
      alertStyle: {
        default: null,
        parseHTML: (element) =>
          normalizeAlertStyle((element as HTMLElement).getAttribute("data-alert-style")),
        renderHTML: (attributes) => {
          const style = normalizeAlertStyle(attributes.alertStyle);
          return style ? { "data-alert-style": style } : {};
        },
      },
      title: {
        default: null,
        parseHTML: (element) =>
          normalizeAlertTitle((element as HTMLElement).getAttribute("data-alert-title")),
        renderHTML: (attributes) => {
          const title = normalizeAlertTitle(attributes.title);
          return title ? { "data-alert-title": title } : {};
        },
      },
      // litemd: alias keyword of a container alert (`::: info` / `::: danger`), written back as written
      keyword: {
        default: null,
        parseHTML: (element) => {
          const el = element as HTMLElement;
          return aliasFor(el.getAttribute("data-alert-keyword"), normalizeAlertType(el.getAttribute("data-alert-type"))) ?? null;
        },
        renderHTML: (attributes) => {
          const keyword = aliasFor(attributes.keyword, normalizeAlertType(attributes.alertType));
          return keyword ? { "data-alert-keyword": keyword } : {};
        },
      },
      fenceLength: {
        default: null,
        parseHTML: (element) =>
          normalizeFenceLength((element as HTMLElement).getAttribute("data-alert-fence-length")),
        renderHTML: (attributes) => {
          const len = normalizeFenceLength(attributes.fenceLength);
          return len ? { "data-alert-fence-length": String(len) } : {};
        },
      },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-alert-type]" }];
  },

  renderHTML({ node, HTMLAttributes }) {
    const alertType = normalizeAlertType(node.attrs.alertType);
    const customTitle = normalizeAlertTitle(node.attrs.title);
    return [
      "div",
      {
        ...HTMLAttributes,
        class: `alert-block alert-${alertType.toLowerCase()}`,
      },
      ["div", { class: "alert-title", contenteditable: "false" }, renderAlertTitleContent(alertType, customTitle, aliasFor(node.attrs.keyword, alertType))],
      ["div", { class: "alert-content" }, 0],
    ];
  },

  addCommands() {
    return {
      insertAlertBlock:
        (alertType = DEFAULT_ALERT_TYPE) =>
        ({ state, dispatch }) => {
          const nodeType = state.schema.nodes.alertBlock;
          if (!nodeType) return false;

          // A selection is WRAPPED, not ignored. This used to drop an empty
          // alert after the selection and leave the text alone, while Source
          // mode folded the text in — the same button, two outcomes.
          const wrapping = wrapSpannedBlocks(state, (content) =>
            nodeType.create({ alertType }, content),
          );
          if (wrapping) {
            if (dispatch) dispatch(wrapping);
            return true;
          }

          const alertNode = createAlertBlockNode(state, alertType);
          if (!alertNode) return false;

          const insertPos = blockInsertPos(state.selection);

          if (!dispatch) return true;

          const tr = state.tr.insert(insertPos, alertNode);
          tr.setSelection(TextSelection.near(tr.doc.resolve(insertPos + 2)));
          dispatch(tr.scrollIntoView());
          return true;
        },

      setAlertType:
        (alertType) =>
        ({ state, dispatch }) => {
          const normalized = normalizeAlertType(alertType);
          const { $from } = state.selection;
          for (let d = $from.depth; d >= 1; d--) {
            const node = $from.node(d);
            if (node.type.name === "alertBlock") {
              if (normalizeAlertType(node.attrs.alertType) === normalized) return true;
              if (dispatch) {
                const pos = $from.before(d);
                // Switching the type drops an alias keyword (`::: info` switched to WARNING is `::: warning`)
                dispatch(state.tr.setNodeMarkup(pos, null, { ...node.attrs, alertType: normalized, keyword: null }));
              }
              return true;
            }
          }
          return false;
        },
    };
  },

  addProseMirrorPlugins() {
    let menu: AlertTypeMenu | null = null;
    return [
      new Plugin({
        key: alertTypeMenuPluginKey,
        view(editorView) {
          menu = new AlertTypeMenu(editorView, ALERT_TYPES);
          return {
            update(view) {
              menu?.updateView(view);
            },
            destroy() {
              menu?.destroy();
              menu = null;
            },
          };
        },
        props: {
          handleDOMEvents: {
            mousedown(view, event) {
              if (!view.editable) return false;
              const target = event.target;
              if (!(target instanceof Element)) return false;
              if (!target.closest(".alert-title")) return false;
              event.preventDefault();
              return true;
            },
            click(view, event) {
              if (!view.editable || !menu) return false;
              const target = event.target;
              if (!(target instanceof Element)) return false;
              const titleEl = target.closest<HTMLElement>(".alert-title");
              if (!titleEl) return false;
              const blockEl = titleEl.closest<HTMLElement>(".alert-block");
              if (!blockEl) return false;

              event.preventDefault();
              event.stopPropagation();

              if (menu.isOpenFor(titleEl)) {
                menu.hide();
                return true;
              }

              const nodePos = findAlertBlockPos(view, blockEl);
              if (nodePos === null) return false;
              const alertNode = view.state.doc.nodeAt(nodePos);
              if (!alertNode || alertNode.type.name !== "alertBlock") return false;

              const currentType = normalizeAlertType(alertNode.attrs.alertType);
              menu.show({
                titleEl,
                currentType,
                onSelect: (nextType) => {
                  const latest = view.state.doc.nodeAt(nodePos);
                  if (!latest || latest.type.name !== "alertBlock") return;
                  if (normalizeAlertType(latest.attrs.alertType) === nextType) return;
                  view.dispatch(
                    view.state.tr.setNodeMarkup(nodePos, null, {
                      ...latest.attrs,
                      alertType: nextType,
                    }),
                  );
                },
              });
              return true;
            },
          },
        },
      }),
    ];
  },
});
