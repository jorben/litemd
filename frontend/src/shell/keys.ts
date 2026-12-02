// 页面侧的快捷键表（技术方案 3.6 节、docs/keybindings.md）。
// 加速键由 Go 菜单表导出（internal/menu/testdata/accelerators.json），页面与原生菜单同一份数据。
// 原生菜单与编辑器可能都收到同一个按键（V5「菜单加速键与编辑器键位不重复触发」）：
// 页面在捕获阶段先按这张表执行命令并阻止编辑器自身的键位；原生菜单随后发来的同一命令在
// DEDUPE_MS 内被忽略。
import table from "../../../internal/menu/testdata/accelerators.json";

export const DEDUPE_MS = 150;

export interface KeyLike {
  code: string;
  /** 按键打出的字符（KeyboardEvent.key），用于识别 AltGr 输入 */
  key?: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  getModifierState?(key: string): boolean;
}

const KEY_CODE: Record<string, string> = {
  ".": "Period", ",": "Comma", "-": "Minus", Plus: "Equal", "=": "Equal", "\\": "Backslash", "`": "Backquote", "/": "Slash",
};

interface Parsed {
  meta: boolean;
  ctrl: boolean;
  alt: boolean;
  shift: boolean | null; // null：不检查（Plus 有无 Shift 都行）
  code: string;
  char: string | null; // 键上的字符（小写），用于识别 Windows 上 Ctrl+Alt 打出的其他字符；null：不检查
}

export function parseAccel(accel: string, mac: boolean): Parsed | null {
  const parts = accel.split("+").filter(Boolean);
  if (accel.endsWith("+Plus") || accel === "Plus") parts.splice(parts.length - 1, 1, "Plus");
  const key = parts.pop();
  if (!key) return null;
  const mods = new Set(parts.map((p) => p.toLowerCase()));
  let code: string;
  let char: string | null = key.toLowerCase();
  if (/^[a-z]$/i.test(key)) code = "Key" + key.toUpperCase();
  else if (/^[0-9]$/.test(key)) code = "Digit" + key;
  else if (KEY_CODE[key]) {
    code = KEY_CODE[key]!;
    if (key === "Plus") char = null;
  } else return null;
  const cmdOrCtrl = mods.has("cmdorctrl") || mods.has("commandorcontrol");
  return {
    meta: mac ? cmdOrCtrl || mods.has("cmd") : mods.has("cmd"),
    ctrl: mac ? mods.has("ctrl") : cmdOrCtrl || mods.has("ctrl"),
    alt: mods.has("alt"),
    shift: key === "Plus" ? null : mods.has("shift"),
    code,
    char,
  };
}

export function matches(p: Parsed, e: KeyLike): boolean {
  const code = e.code === "NumpadAdd" ? "Equal" : e.code === "NumpadSubtract" ? "Minus" : e.code;
  return (
    code === p.code &&
    e.metaKey === p.meta &&
    e.ctrlKey === p.ctrl &&
    e.altKey === p.alt &&
    (p.shift === null || e.shiftKey === p.shift)
  );
}

export function acceleratorTable(mac: boolean): Record<string, string> {
  return (mac ? table.mac : table.other) as Record<string, string>;
}

/**
 * 按键对应的页面命令 ID（没有时返回 null）。windows 为真时按 Windows 处理 AltGr（见 typesOtherChar）。
 *
 * AltGr 打出的字符是输入，不是快捷键：Windows 上 AltGr 在页面里表现为 Ctrl+Alt，法语键盘的 # { [ |、
 * 德语的 }、西语的 @ 都是 AltGr+数字，按物理键位匹配会被当成「标题 n」「正文」。浏览器报告了 AltGraph
 * 时一律不当快捷键（Linux 上 AltGr 不带 Ctrl，本来也匹配不上）。
 */
export function commandForKey(e: KeyLike, mac: boolean, windows = false): string | null {
  if (!mac && e.getModifierState?.("AltGraph")) return null;
  for (const [id, accel] of Object.entries(acceleratorTable(mac))) {
    const p = parseAccel(accel, mac);
    if (p && matches(p, e) && !(windows && typesOtherChar(p, e))) return id;
  }
  return null;
}

/**
 * Windows 把 Ctrl+Alt 当作 AltGr：同时按下 Ctrl 和 Alt 时，打出的字符不是快捷键上的那个键（如法语键盘
 * Ctrl+Alt+3 打出 #），就是在输入字符。与 prosemirror-keymap 的处理一致（Windows 上 Ctrl+Alt 只按
 * 打出的字符匹配，不按物理键位）。
 */
function typesOtherChar(p: Parsed, e: KeyLike): boolean {
  if (!e.ctrlKey || !e.altKey || p.char === null || !e.key || [...e.key].length !== 1) return false;
  return e.key.toLowerCase() !== p.char;
}

/**
 * 焦点在编辑器之外的文本输入处（查找栏等）时不作用于文档的命令：撤销 / 重做走输入框自己的撤销栈，
 * 粘贴为纯文本和文字格式命令不执行。全选是原生菜单角色，本来就作用于焦点所在处。
 */
export const FIELD_COMMANDS: ReadonlySet<string> = new Set([
  "undo", "redo", "paste-plain",
  "paragraph", "heading-1", "heading-2", "heading-3", "heading-4", "heading-5", "heading-6",
  "bullet-list", "ordered-list", "task-list", "blockquote", "code-block", "table", "math-block", "hr",
  "bold", "italic", "strike", "highlight", "inline-code", "clear-format", "link",
]);

const NON_TEXT_INPUT = new Set(["button", "checkbox", "color", "file", "hidden", "image", "radio", "range", "reset", "submit"]);

/** el 是不是编辑器（editors）之外的文本输入处：文本类 input、textarea、编辑器外的 contenteditable。 */
export function isTextField(el: EventTarget | null, editors: ReadonlyArray<Element | null | undefined>): boolean {
  if (!(el instanceof Element)) return false;
  // 文本输入框即使在编辑器里（行内公式的源码输入框）也算：撤销、加粗等交给输入框自己
  if (el instanceof HTMLInputElement) return !NON_TEXT_INPUT.has(el.type);
  if (el instanceof HTMLTextAreaElement) return true;
  if (editors.some((r) => r?.contains(el))) return false;
  return el.closest('[contenteditable]:not([contenteditable="false"])') !== null;
}

/** 同一命令在短时间内的重复触发（键盘 + 原生菜单）只执行一次。 */
export class Deduper {
  private last = new Map<string, number>();
  constructor(private readonly now: () => number = () => performance.now()) {}
  shouldRun(id: string): boolean {
    const t = this.now();
    const prev = this.last.get(id);
    this.last.set(id, t);
    return prev === undefined || t - prev > DEDUPE_MS;
  }
}
