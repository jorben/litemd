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
import { TextSelection } from "@tiptap/pm/state";
import type { Content } from "mdast";
import { parseInlineMarkdown } from "@/utils/markdownPipeline/inlineParser";
import { blockInsertPos } from "../shared/blockInsertPos";
import { wrapSpannedBlocks } from "../shared/wrapBlocks";
import { sourceLineAttr } from "../shared/sourceLineAttr";
import "./alert-block.css";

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
    };
  }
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

function renderAlertTitleContent(alertType: AlertType, title: string | null): DomSpecChild {
  if (!title) return alertType;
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
      ["div", { class: "alert-title", contenteditable: "false" }, renderAlertTitleContent(alertType, customTitle)],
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
    };
  },
});
