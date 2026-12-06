// LiteMd extension: fenced container alert blocks (`::: tip`, `::: note`, `::: important`,
// `::: warning`, `::: caution`, plus the VitePress / Docusaurus `::: info`, `::: danger` and
// `::: details`) with optional custom title and round-trip preservation.
/**
 * Container Alert Block — Remark / Micromark Plugin
 *
 * Purpose: Parses VitePress / VuePress / Docusaurus-style fenced container blocks
 * (`::: tip`, `::: note`, `::: important`, `::: warning`, `::: caution`, optional
 * custom title) into `alert` MDAST nodes with `style: "container"`, and serializes
 * them back to their fenced container syntax.
 *
 * Key decisions:
 *   - Implemented at the micromark `flow` level using `chunkDocument` (`contentType: "document"`)
 *     so body content supports full Markdown (lists, code blocks, tables, blockquotes,
 *     math, nested containers) with exact original source positions for writeback fidelity.
 *   - Strictly limited to the 5 alert types: `note`, `tip`, `important`, `warning`, `caution`
 *     (case-insensitive), plus litemd's aliases `info` (NOTE style) and `danger` (CAUTION style)
 *     — kept in `keyword` so they are written back as written — and `details`, which becomes a
 *     `details` MDAST node with `style: "container"` (a collapsible block, written back as
 *     `::: details`). Other `::: foo` blocks are left untouched as ordinary Markdown.
 *   - Tracks fenced code blocks and nested containers inside the body so `:::` inside
 *     code fences or nested containers does not prematurely close the outer block.
 *   - Unclosed containers backtrack cleanly (`nok`) instead of swallowing the rest of the file.
 *
 * @coordinates-with mdastContainerConverters.ts — converts `alert` MDAST to PM `alertBlock`
 * @coordinates-with pmBlockConverters.ts — converts PM `alertBlock` (container style) to `alert` MDAST
 * @coordinates-with dialectDescriptors.ts — registers `remarkContainerAlert` across parse modes
 * @coordinates-with serializer.ts — registers `toMarkdown` handler for `alert` nodes
 * @module utils/markdownPipeline/plugins/containerAlert
 */

import type { BlockContent, Root } from "mdast";
import type { Plugin } from "unified";
import type { Alert, AlertKeywordAlias, AlertType, Details } from "../types";

// ---- Local micromark tokenizer types (no extra transitive package dependency) ----

type Code = number | null;

interface Point {
  line: number;
  column: number;
  offset: number;
  _index: number;
  _bufferIndex: number;
}

interface Token {
  type: string;
  start: Point;
  end: Point;
  contentType?: "document" | "flow" | "content" | "string" | "text";
  previous?: Token;
  next?: Token;
}

type Event = [kind: "enter" | "exit", token: Token, context: TokenizeContext];
type State = (code: Code) => State | undefined;

interface Effects {
  enter: (type: string, fields?: Partial<Token>) => Token;
  exit: (type: string) => Token;
  consume: (code: Code) => void;
  attempt: (construct: Construct, ok: State, nok: State) => State;
  check: (construct: Construct, ok: State, nok: State) => State;
}

interface Construct {
  name?: string;
  concrete?: boolean;
  partial?: boolean;
  tokenize: (this: TokenizeContext, effects: Effects, ok: State, nok: State) => State;
}

interface TokenizeContext {
  events: Event[];
  parser: {
    lazy: Record<number, boolean | undefined>;
    constructs: { disable: { null?: string[] } };
  };
  interrupt?: boolean;
  now: () => Point;
  sliceSerialize: (token: Pick<Token, "start" | "end">, expandTabs?: boolean) => string;
}

// ---- Character predicates (matching micromark-util-character) ----

const COLON = 58; // :
const BACKTICK = 96; // `
const TILDE = 126; // ~

/** litemd: alias keywords and the alert type whose style they use. */
export const ALERT_KEYWORD_ALIASES: Readonly<Record<AlertKeywordAlias, AlertType>> = {
  info: "NOTE",
  danger: "CAUTION",
};

/** What a container keyword opens: an alert type, or a collapsible details block. */
type ContainerKind = AlertType | "DETAILS";

const CONTAINER_KEYWORDS: Readonly<Record<string, ContainerKind>> = {
  note: "NOTE",
  tip: "TIP",
  important: "IMPORTANT",
  warning: "WARNING",
  caution: "CAUTION",
  ...ALERT_KEYWORD_ALIASES,
  details: "DETAILS",
};

/** Default summary of an untitled `::: details` (VitePress shows the same). */
export const CONTAINER_DETAILS_SUMMARY = "Details";

function isLineEnding(code: Code): boolean {
  return code !== null && code < -2;
}

function isSpace(code: Code): boolean {
  return code === -2 || code === -1 || code === 32;
}

function isAsciiAlpha(code: Code): boolean {
  return code !== null && ((code >= 65 && code <= 90) || (code >= 97 && code <= 122));
}

function containerKind(word: string): ContainerKind | null {
  const key = word.toLowerCase();
  return Object.hasOwn(CONTAINER_KEYWORDS, key) ? CONTAINER_KEYWORDS[key] : null;
}

/** The alias `keyword` when it still names `alertType` (a type switch drops it), else undefined. */
export function aliasFor(keyword: unknown, alertType: unknown): AlertKeywordAlias | undefined {
  if (typeof keyword !== "string") return undefined;
  const key = keyword.toLowerCase() as AlertKeywordAlias;
  return Object.hasOwn(ALERT_KEYWORD_ALIASES, key) && ALERT_KEYWORD_ALIASES[key] === alertType ? key : undefined;
}

/**
 * Inspect a single raw body line (without line ending) to track fenced code blocks
 * and nested container alerts so `:::` inside them never prematurely closes the outer container.
 */
interface BodyFenceState {
  codeFenceChar: number;
  codeFenceSize: number;
  nestedDepth: number;
}

function updateBodyFenceState(state: BodyFenceState, line: string): void {
  // Strip up to 3 leading spaces (4+ is indented code, never a fence)
  let i = 0;
  while (i < line.length && i < 3 && line.charCodeAt(i) === 32) i++;
  if (i < line.length && (line.charCodeAt(i) === 32 || line.charCodeAt(i) === 9)) return;

  const ch = line.charCodeAt(i);

  if (state.codeFenceChar !== 0) {
    // Inside a fenced code block: only look for a matching closing fence
    if (ch !== state.codeFenceChar) return;
    let run = 0;
    while (i + run < line.length && line.charCodeAt(i + run) === state.codeFenceChar) run++;
    if (run >= state.codeFenceSize && /^[ \t]*$/.test(line.slice(i + run))) {
      state.codeFenceChar = 0;
      state.codeFenceSize = 0;
    }
    return;
  }

  // Opening fenced code block (``` or ~~~)
  if (ch === BACKTICK || ch === TILDE) {
    let run = 0;
    while (i + run < line.length && line.charCodeAt(i + run) === ch) run++;
    if (run >= 3) {
      const rest = line.slice(i + run);
      // CommonMark: backtick fence info string cannot contain backticks
      if (ch === BACKTICK && rest.includes("`")) return;
      state.codeFenceChar = ch;
      state.codeFenceSize = run;
    }
    return;
  }

  // Nested container alert opener or closer
  if (ch === COLON) {
    let run = 0;
    while (i + run < line.length && line.charCodeAt(i + run) === COLON) run++;
    if (run < 3) return;
    const rest = line.slice(i + run);
    if (/^[ \t]*$/.test(rest)) {
      if (state.nestedDepth > 0) state.nestedDepth -= 1;
      return;
    }
    const match = rest.match(/^[ \t]*([A-Za-z]+)(?:[ \t]|$)/);
    if (match && containerKind(match[1])) {
      state.nestedDepth += 1;
    }
  }
}

// ---- Micromark flow construct ----

const nonLazyContinuation: Construct = {
  partial: true,
  tokenize(effects, ok, nok) {
    const self = this;
    return function start(code) {
      if (code === null) return nok(code);
      effects.enter("lineEnding");
      effects.consume(code);
      effects.exit("lineEnding");
      return function lineStart(nextCode) {
        return self.parser.lazy[self.now().line] ? nok(nextCode) : ok(nextCode);
      };
    };
  },
};

/** Consume horizontal whitespace inside a leaf token (micromark requires a leaf token around consume). */
function consumeSpaces(
  effects: Effects,
  next: State,
  type: "whitespace" | "linePrefix",
  max?: number,
): State {
  const limit = max ?? Infinity;
  let size = 0;
  return function start(code: Code): State | undefined {
    if (isSpace(code) && size < limit) {
      effects.enter(type);
      return more(code);
    }
    return next(code);
  };
  function more(code: Code): State | undefined {
    if (isSpace(code) && size < limit) {
      effects.consume(code);
      size += 1;
      return more;
    }
    effects.exit(type);
    return next(code);
  }
}

function tokenizeContainerAlert(
  this: TokenizeContext,
  effects: Effects,
  ok: State,
  nok: State,
): State {
  const self = this;
  const tail = self.events[self.events.length - 1];
  const initialSize =
    tail && tail[1].type === "linePrefix" ? self.sliceSerialize(tail[1], true).length : 0;

  let sizeOpen = 0;
  let typeBuf = "";
  let previousChunk: Token | undefined;
  let currentLine = "";
  const fenceState: BodyFenceState = { codeFenceChar: 0, codeFenceSize: 0, nestedDepth: 0 };

  const closingFenceConstruct: Construct = {
    partial: true,
    tokenize: tokenizeClosingFence,
  };

  const nextLineIsOuterClose: Construct = {
    partial: true,
    tokenize(subEffects, subOk, subNok) {
      return function start(code) {
        if (!isLineEnding(code)) return subNok(code);
        subEffects.enter("lineEnding");
        subEffects.consume(code);
        subEffects.exit("lineEnding");
        return function afterEol(nextCode) {
          if (nextCode === null || self.parser.lazy[self.now().line]) return subNok(nextCode);
          return subEffects.attempt(closingFenceConstruct, subOk, subNok)(nextCode);
        };
      };
    },
  };

  return start;

  function start(code: Code): State | undefined {
    if (code !== COLON) return nok(code);
    effects.enter("containerAlert");
    effects.enter("containerAlertFenceOpen");
    effects.enter("containerAlertFenceOpenSequence");
    return sequenceOpen(code);
  }

  function sequenceOpen(code: Code): State | undefined {
    if (code === COLON) {
      effects.consume(code);
      sizeOpen += 1;
      return sequenceOpen;
    }
    if (sizeOpen < 3) return nok(code);
    effects.exit("containerAlertFenceOpenSequence");
    return consumeSpaces(effects, beforeType, "whitespace")(code);
  }

  function beforeType(code: Code): State | undefined {
    if (!isAsciiAlpha(code)) return nok(code);
    effects.enter("containerAlertType");
    return readType(code);
  }

  function readType(code: Code): State | undefined {
    if (isAsciiAlpha(code)) {
      if (typeBuf.length >= 16) return nok(code);
      typeBuf += String.fromCharCode(code as number);
      effects.consume(code);
      return readType;
    }
    if (!containerKind(typeBuf)) return nok(code);
    if (code === null || (!isSpace(code) && !isLineEnding(code))) return nok(code);
    effects.exit("containerAlertType");
    if (isLineEnding(code)) return openFenceEnd(code);
    return consumeSpaces(effects, beforeTitle, "whitespace")(code);
  }

  function beforeTitle(code: Code): State | undefined {
    if (code === null) return nok(code);
    if (isLineEnding(code)) return openFenceEnd(code);
    effects.enter("containerAlertTitle");
    return readTitle(code);
  }

  function readTitle(code: Code): State | undefined {
    if (code === null) return nok(code);
    if (isLineEnding(code)) {
      effects.exit("containerAlertTitle");
      return openFenceEnd(code);
    }
    effects.consume(code);
    return readTitle;
  }

  function openFenceEnd(code: Code): State | undefined {
    effects.exit("containerAlertFenceOpen");
    return effects.attempt(nonLazyContinuation, bodyLineStart, nok)(code);
  }

  function bodyLineStart(code: Code): State | undefined {
    if (code === null) return nok(code);
    if (fenceState.codeFenceChar === 0 && fenceState.nestedDepth === 0) {
      return effects.attempt(closingFenceConstruct, closeContainer, startBodyContent)(code);
    }
    return startBodyContent(code);
  }

  function startBodyContent(code: Code): State | undefined {
    currentLine = "";
    if (initialSize > 0) {
      return consumeSpaces(effects, afterInitialIndent, "linePrefix", initialSize)(code);
    }
    return afterInitialIndent(code);
  }

  function afterInitialIndent(code: Code): State | undefined {
    // Empty line right before closing fence: skip creating an empty chunk
    if (isLineEnding(code)) {
      if (fenceState.codeFenceChar === 0 && fenceState.nestedDepth === 0) {
        return effects.check(nextLineIsOuterClose, beforeOuterCloseEol, consumeBlankLineChunk)(code);
      }
      return consumeBlankLineChunk(code);
    }
    if (code === null) return nok(code);
    enterBodyChunk();
    return consumeBodyChar(code);
  }

  function enterBodyChunk(): void {
    const token = effects.enter("chunkDocument", { contentType: "document" });
    if (previousChunk) {
      previousChunk.next = token;
      token.previous = previousChunk;
    }
    previousChunk = token;
  }

  function consumeBlankLineChunk(code: Code): State | undefined {
    enterBodyChunk();
    effects.consume(code);
    effects.exit("chunkDocument");
    return afterChunkEol;
  }

  function consumeBodyChar(code: Code): State | undefined {
    if (code === null) return nok(code);
    if (isLineEnding(code)) {
      updateBodyFenceState(fenceState, currentLine);
      if (fenceState.codeFenceChar === 0 && fenceState.nestedDepth === 0) {
        return effects.check(nextLineIsOuterClose, exitChunkBeforeClose, consumeChunkEol)(code);
      }
      return consumeChunkEol(code);
    }
    if (code >= 0) currentLine += String.fromCharCode(code);
    else if (code === -1) currentLine += "\t";
    else if (code === -2) currentLine += " ";
    effects.consume(code);
    return consumeBodyChar;
  }

  function exitChunkBeforeClose(code: Code): State | undefined {
    effects.exit("chunkDocument");
    return beforeOuterCloseEol(code);
  }

  function beforeOuterCloseEol(code: Code): State | undefined {
    return effects.attempt(nonLazyContinuation, expectClosingFence, nok)(code);
  }

  function expectClosingFence(code: Code): State | undefined {
    return effects.attempt(closingFenceConstruct, closeContainer, nok)(code);
  }

  function consumeChunkEol(code: Code): State | undefined {
    effects.consume(code);
    effects.exit("chunkDocument");
    return afterChunkEol;
  }

  function afterChunkEol(code: Code): State | undefined {
    if (code === null || self.parser.lazy[self.now().line]) return nok(code);
    return bodyLineStart(code);
  }

  function closeContainer(code: Code): State | undefined {
    effects.exit("containerAlert");
    return ok(code);
  }

  function tokenizeClosingFence(
    this: TokenizeContext,
    subEffects: Effects,
    subOk: State,
    subNok: State,
  ): State {
    let size = 0;
    const maxIndent = self.parser.constructs.disable.null?.includes("codeIndented") ? undefined : 3;

    return consumeSpaces(subEffects, beforeCloseColons, "linePrefix", maxIndent);

    function beforeCloseColons(code: Code): State | undefined {
      if (code !== COLON) return subNok(code);
      subEffects.enter("containerAlertFenceClose");
      subEffects.enter("containerAlertFenceCloseSequence");
      return closeColons(code);
    }

    function closeColons(code: Code): State | undefined {
      if (code === COLON) {
        subEffects.consume(code);
        size += 1;
        return closeColons;
      }
      if (size < sizeOpen) return subNok(code);
      subEffects.exit("containerAlertFenceCloseSequence");
      return consumeSpaces(subEffects, afterCloseSpaces, "whitespace")(code);
    }

    function afterCloseSpaces(code: Code): State | undefined {
      if (code === null || isLineEnding(code)) {
        subEffects.exit("containerAlertFenceClose");
        return subOk(code);
      }
      return subNok(code);
    }
  }
}

const containerAlertConstruct: Construct = {
  name: "containerAlert",
  concrete: true,
  tokenize: tokenizeContainerAlert,
};

const containerAlertSyntax = {
  flow: {
    [COLON]: [containerAlertConstruct],
  },
};

// ---- mdast-util-from-markdown extension ----

interface CompileContext {
  enter: (node: unknown, token: Token) => void;
  exit: (token: Token) => void;
  stack: unknown[];
  sliceSerialize: (token: Token) => string;
}

const containerAlertFromMarkdown = {
  enter: {
    containerAlert(this: CompileContext, token: Token) {
      const node: Alert = {
        type: "alert",
        alertType: "NOTE",
        style: "container",
        children: [],
      };
      this.enter(node, token);
    },
  },
  exit: {
    containerAlertFenceOpenSequence(this: CompileContext, token: Token) {
      const node = this.stack[this.stack.length - 1] as Alert;
      const len = this.sliceSerialize(token).length;
      if (len > 3) node.fenceLength = len;
    },
    containerAlertType(this: CompileContext, token: Token) {
      const node = this.stack[this.stack.length - 1] as Alert;
      const word = this.sliceSerialize(token);
      const kind = containerKind(word);
      if (kind === "DETAILS") {
        // The node was entered as an alert before its keyword was read: turn it into details.
        const mutable = node as unknown as { type: string; alertType?: AlertType; style?: string };
        delete mutable.alertType;
        mutable.type = "details";
        mutable.style = "container";
        return;
      }
      if (kind) {
        node.alertType = kind;
        const alias = aliasFor(word, kind);
        if (alias) node.keyword = alias;
      }
    },
    containerAlertTitle(this: CompileContext, token: Token) {
      const node = this.stack[this.stack.length - 1] as Alert | Details;
      const title = this.sliceSerialize(token).trim();
      if (!title) return;
      if (node.type === "details") node.summary = title;
      else node.title = title;
    },
    containerAlert(this: CompileContext, token: Token) {
      this.exit(token);
    },
  },
};

// ---- mdast-util-to-markdown extension ----

interface AlertHandlerState {
  enter: (type: string) => () => void;
  containerFlow: (node: unknown, info: unknown) => string;
  createTracker: (info: unknown) => {
    move: (value: string) => string;
    current: () => { before: string; after: string };
  };
}

/**
 * Find the longest container fence among nested container descendants (alerts and
 * `::: details`) so outer fence is strictly longer.
 */
function maxNestedFenceLength(children: readonly BlockContent[]): number {
  let max = 0;
  for (const child of children) {
    const asContainer = child as unknown as Alert | Details;
    if ((asContainer.type === "alert" || asContainer.type === "details") && asContainer.style === "container") {
      const inner = Math.max(
        asContainer.fenceLength ?? 3,
        maxNestedFenceLength(asContainer.children as BlockContent[]) + 1,
      );
      if (inner > max) max = inner;
    } else if ("children" in child && Array.isArray((child as { children?: unknown[] }).children)) {
      const nested = maxNestedFenceLength((child as { children: BlockContent[] }).children);
      if (nested > max) max = nested;
    }
  }
  return max;
}

export function alertToMarkdownHandler(
  node: Alert,
  _parent: unknown,
  state: AlertHandlerState,
  info: { before: string; after: string },
): string {
  const exit = state.enter("alert");
  const tracker = state.createTracker(info);

  if (node.style === "container") {
    const minFence = Math.max(3, node.fenceLength ?? 3, maxNestedFenceLength(node.children) + 1);
    const fence = ":".repeat(minFence);
    const typeName = aliasFor(node.keyword, node.alertType) ?? String(node.alertType ?? "NOTE").toLowerCase();
    const title = node.title?.trim();
    const openLine = title ? `${fence} ${typeName} ${title}` : `${fence} ${typeName}`;

    let value = tracker.move(openLine);
    value += tracker.move("\n");
    const content = state.containerFlow(node, tracker.current()).trimEnd();
    if (content) {
      value += tracker.move(content);
      value += tracker.move("\n");
    }
    value += tracker.move(fence);
    exit();
    return value;
  }

  // Fallback for non-container `alert` nodes: serialize as GitHub alert blockquote
  const alertType = String(node.alertType ?? "NOTE").toUpperCase();
  const body = state.containerFlow(node, tracker.current()).trimEnd();
  const lines = [`> [!${alertType}]`];
  if (body) {
    for (const line of body.split("\n")) {
      lines.push(line ? `> ${line}` : ">");
    }
  }
  const value = tracker.move(lines.join("\n"));
  exit();
  return value;
}

/** State handed to the `::: details` writer (a subset of mdast-util-to-markdown's state). */
export interface ContainerDetailsState extends AlertHandlerState {
  containerPhrasing: (node: unknown, info: { before: string; after: string }) => string;
}

/**
 * Write a `details` node with `style: "container"` as `::: details Summary` … `:::`.
 * Called by the details serializer. An untitled block (summary is the default) is written
 * without a summary; `open` cannot be expressed in this syntax and is not written.
 */
export function containerDetailsToMarkdown(
  node: Details,
  state: ContainerDetailsState,
  info: { before: string; after: string },
): string {
  const exit = state.enter("details");
  const tracker = state.createTracker(info);
  const minFence = Math.max(3, node.fenceLength ?? 3, maxNestedFenceLength(node.children as BlockContent[]) + 1);
  const fence = ":".repeat(minFence);

  let summary = node.summary ?? "";
  if (node.summaryChildren && node.summaryChildren.length > 0) {
    const exitPhrasing = state.enter("phrasing");
    summary = state.containerPhrasing({ type: "paragraph", children: node.summaryChildren }, { before: " ", after: "\n" });
    exitPhrasing();
  }
  summary = summary.replace(/\s*\n\s*/g, " ").trim();
  if (summary === CONTAINER_DETAILS_SUMMARY) summary = "";

  let value = tracker.move(summary ? `${fence} details ${summary}` : `${fence} details`);
  value += tracker.move("\n");
  const content = state.containerFlow(node, tracker.current()).trimEnd();
  if (content) {
    value += tracker.move(content);
    value += tracker.move("\n");
  }
  value += tracker.move(fence);
  exit();
  return value;
}

export const containerAlertToMarkdown = {
  handlers: {
    alert: alertToMarkdownHandler,
  },
};

/**
 * Remark plugin that parses and serializes `::: tip / note / important / warning / caution`
 * fenced container alert blocks (plus `info` / `danger` aliases and `::: details`; the details
 * serializer writes `::: details` back through `containerDetailsToMarkdown`).
 */
export const remarkContainerAlert: Plugin<[], Root> = function remarkContainerAlert() {
  const data = this.data() as {
    micromarkExtensions?: unknown[];
    fromMarkdownExtensions?: unknown[];
    toMarkdownExtensions?: unknown[];
  };
  (data.micromarkExtensions ??= []).push(containerAlertSyntax);
  (data.fromMarkdownExtensions ??= []).push(containerAlertFromMarkdown);
  (data.toMarkdownExtensions ??= []).push(containerAlertToMarkdown);
};
