// 复制到 Word 等文字处理软件的 HTML（internal/richclip 写进系统剪贴板的 public.html）。
//
// ProseMirror 复制时写的 HTML 只有结构，没有样式；macOS 的 WebKit 写剪贴板前还会给每个块补一串浏览器默认值的
// 内联样式。Word 粘贴这样的 HTML，段落是「普通(网站)」样式（12～13.5pt、段前段后 5pt），中文有时是宋体，
// 不是目标文档的默认样式。这里把 ProseMirror 的 HTML 改写成 Word 能按自己默认样式接收的形式（在 Word for Mac
// 上逐项实测过）：
//   - 段落带 class="MsoNormal"：Word 映射到「正文」样式；样式表里的 margin:0 让段距回到「正文」自己的设置，
//     mso-*-theme-font 让字体跟随文档主题（不写死宋体）。字号、颜色一律不写，跟随目标文档。
//   - 标题、列表、代码块、表格 Word 本来就映射到内置样式（标题 1–6、HTML 预设格式等），不另加样式。
//   - 去掉编辑器用的属性（sourceline、id、data-*、contenteditable……），Word 不认识的结构改写成段落：
//     任务列表的复选框换成 ☐ / ☑，提示块、折叠块、脚注变成普通段落；frontmatter 不复制。
//   - 本地图片内联为 data:（Word 读不到文档的相对路径；file:// 地址会让 Word 粘贴时卡住）。
//
// LiteMd 之间的复制粘贴不用这份 HTML：WebKit 的同源数据里有原始 HTML，richclip 原样保留。
import { refKind } from "./pasteAssets";

/** 给段落、引用定默认样式的样式表（见文件头）。 */
export const WORD_STYLE =
  "p.MsoNormal{margin:0;mso-ascii-theme-font:minor-latin;mso-fareast-theme-font:minor-fareast;" +
  "mso-hansi-theme-font:minor-latin;mso-bidi-theme-font:minor-bidi}blockquote{margin-top:0;margin-bottom:0}";

/** 内联图片的总大小上限（data: 地址的字符数），超过后其余图片保留原地址。 */
export const MAX_EMBED_CHARS = 20 * 1024 * 1024;

/** 各元素保留的属性；其余属性一律去掉。 */
const KEEP_ATTRS: Record<string, string[]> = {
  a: ["href"],
  img: ["src", "alt", "title", "width", "height"],
  td: ["colspan", "rowspan", "style"],
  th: ["colspan", "rowspan", "style"],
  ol: ["start"],
};

export interface WordHtmlOptions {
  /** 本地图片的 data: 地址；取不到时返回 null（保留原地址）。不传时不内联。 */
  embedImage?: (src: string) => Promise<string | null>;
}

function unwrap(el: Element): void {
  el.replaceWith(...el.childNodes);
}

/** 把 el 换成一个新元素（保留子节点）。 */
function rename(el: Element, tag: string): HTMLElement {
  const n = el.ownerDocument.createElement(tag);
  n.append(...el.childNodes);
  el.replaceWith(n);
  return n;
}

/** 在 container 的第一个段落开头插入节点；没有段落时插在最前面。 */
function prependToFirstParagraph(container: Element, ...nodes: (Node | string)[]): void {
  const first = container.querySelector("p");
  (first ?? container).prepend(...nodes);
}

function boldParagraph(doc: Document, text: string): HTMLElement {
  const p = doc.createElement("p");
  const b = doc.createElement("b");
  b.textContent = text;
  p.append(b);
  return p;
}

/** Word 不认识的结构改写成段落（见文件头）。 */
function rewriteStructures(root: HTMLElement): void {
  const doc = root.ownerDocument;
  root.querySelectorAll('[data-type="frontmatter"]').forEach((el) => el.remove());

  // 任务列表：复选框换成字符（Word 不认 list-style:none，项目符号照常显示）
  root.querySelectorAll("li.task-list-item").forEach((li) => {
    const checked = li.getAttribute("checked") === "true";
    li.querySelector(":scope > .task-list-checkbox")?.remove();
    const content = li.querySelector(":scope > .task-list-content");
    prependToFirstParagraph(content ?? li, checked ? "☑ " : "☐ ");
    if (content) unwrap(content);
  });

  // 提示块 → 引用，标题加粗
  root.querySelectorAll(".alert-block").forEach((el) => {
    const title = el.querySelector(":scope > .alert-title")?.textContent?.trim() ?? "";
    const body = el.querySelector(":scope > .alert-content");
    const quote = doc.createElement("blockquote");
    if (title) quote.append(boldParagraph(doc, title));
    quote.append(...(body ?? el).childNodes);
    el.replaceWith(quote);
    quote.querySelectorAll(":scope > .alert-title").forEach((t) => t.remove());
  });

  // 折叠块 → 加粗的摘要 + 内容
  root.querySelectorAll("details").forEach((el) => {
    const summary = el.querySelector(":scope > summary");
    if (summary) summary.replaceWith(boldParagraph(doc, summary.textContent?.trim() ?? ""));
    unwrap(el);
  });

  // 脚注：引用只留上标数字，定义变成「上标编号 + 内容」的段落
  root.querySelectorAll('sup[data-type="footnote_reference"]').forEach((sup) => {
    sup.textContent = sup.getAttribute("data-label") ?? sup.textContent;
  });
  root.querySelectorAll('dl[data-type="footnote_definition"]').forEach((dl) => {
    const label = dl.getAttribute("data-label") ?? dl.querySelector("dt")?.textContent ?? "";
    const dd = dl.querySelector("dd");
    const box = doc.createElement("div");
    box.append(...(dd ?? dl).childNodes);
    const sup = doc.createElement("sup");
    sup.textContent = label;
    prependToFirstParagraph(box, sup, " ");
    dl.replaceWith(box);
    unwrap(box);
  });

  // 块级图片 → 段落里的图片；表格去掉横向滚动的外层，加上边框
  root.querySelectorAll("figure").forEach((el) => {
    const img = el.querySelector("img");
    if (!img) return el.remove();
    const p = doc.createElement("p");
    p.append(img);
    el.replaceWith(p);
  });
  root.querySelectorAll(".table-scroll-wrapper").forEach(unwrap);

  // 文档内的锚点（标题、脚注）去掉 id 后失效，只留文字
  root.querySelectorAll('a[href^="#"]').forEach(unwrap);
  root.querySelectorAll("input, button, select, textarea, script, style").forEach((el) => el.remove());
  // 其余的 div（HTML 块等）：含块级内容的展开，只有行内内容的换成段落。先处理里层，外层才看得到换出来的段落
  [...root.querySelectorAll("div")].reverse().forEach((el) => {
    if (el.querySelector("p, ul, ol, pre, table, blockquote, h1, h2, h3, h4, h5, h6, hr")) unwrap(el);
    else rename(el, "p");
  });
}

/** 只保留 KEEP_ATTRS 里的属性；单元格只留 text-align。 */
function cleanAttributes(root: HTMLElement): void {
  for (const el of [root, ...root.querySelectorAll("*")]) {
    const tag = el.tagName.toLowerCase();
    const keep = el === root ? [] : (KEEP_ATTRS[tag] ?? []);
    for (const a of [...el.attributes]) {
      if (!keep.includes(a.name) || (a.name === "title" && !a.value)) el.removeAttribute(a.name);
    }
    if (tag === "td" || tag === "th") {
      // 单元格左右留出 Word 默认的 5.4pt 边距，表头加粗；对齐方式只留 text-align
      const align = /text-align:\s*(left|center|right|justify)/i.exec(el.getAttribute("style") ?? "")?.[1];
      el.setAttribute("style", `padding:0 5.4pt${align ? `;text-align:${align}` : ""}${tag === "th" ? ";font-weight:bold" : ""}`);
    }
    const href = el.getAttribute("href");
    if (href && /^\s*(javascript|vbscript|data):/i.test(href)) el.removeAttribute("href");
    if (tag === "p") el.setAttribute("class", "MsoNormal");
    if (tag === "table") {
      el.setAttribute("border", "1");
      el.setAttribute("cellspacing", "0");
      el.setAttribute("style", "border-collapse:collapse");
    }
  }
}

/** 末尾的空段落（选区到文档末尾时带上的）不复制。 */
function trimTrailingEmpty(root: HTMLElement): void {
  let last = root.lastElementChild;
  while (last && last.tagName === "P" && !last.textContent?.trim() && !last.querySelector("img")) {
    last.remove();
    last = root.lastElementChild;
  }
}

async function embedImages(root: HTMLElement, embed: (src: string) => Promise<string | null>): Promise<void> {
  let budget = MAX_EMBED_CHARS;
  for (const img of [...root.querySelectorAll("img")]) {
    const src = img.getAttribute("src") ?? "";
    if (refKind(src) === "other") continue;
    const data = budget > 0 ? await embed(src).catch(() => null) : null;
    if (data && data.length <= budget) {
      img.setAttribute("src", data);
      budget -= data.length;
    }
  }
}

/** 把 ProseMirror 复制的 HTML 改写成给 Word 用的完整 HTML 文档。 */
export async function buildWordHtml(pmHtml: string, o: WordHtmlOptions = {}): Promise<string> {
  const tpl = document.createElement("template");
  tpl.innerHTML = pmHtml;
  const root = document.createElement("div");
  root.append(tpl.content);
  rewriteStructures(root);
  cleanAttributes(root);
  trimTrailingEmpty(root);
  if (o.embedImage) await embedImages(root, o.embedImage);
  return `<html><head><meta charset="utf-8"><style>${WORD_STYLE}</style></head><body>${root.innerHTML}</body></html>`;
}
