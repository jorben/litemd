// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { TextSelection } from "@tiptap/pm/state";
import type { Slice } from "@tiptap/pm/model";
import type { EditorView } from "@tiptap/pm/view";
import { WysiwygEditor } from "./wysiwyg";
import { buildWordHtml, MAX_EMBED_CHARS, WORD_STYLE } from "./wordClipboard";

const editors: WysiwygEditor[] = [];
afterEach(() => {
  for (const ed of editors.splice(0)) ed.destroy();
  document.body.innerHTML = "";
});

/** 全选后 ProseMirror 写进剪贴板的 HTML（与复制时同一个序列化）。 */
function copiedHtml(md: string): string {
  const el = document.createElement("div");
  document.body.appendChild(el);
  const ed = new WysiwygEditor({ element: el, text: md, editable: false });
  editors.push(ed);
  const v = ed.editor.view;
  v.dispatch(v.state.tr.setSelection(TextSelection.create(v.state.doc, 0, v.state.doc.content.size)));
  const view = v as EditorView & { serializeForClipboard(s: Slice): { dom: HTMLElement } };
  return view.serializeForClipboard(v.state.selection.content()).dom.innerHTML;
}

function body(html: string): HTMLElement {
  const d = new DOMParser().parseFromString(html, "text/html");
  return d.body;
}

describe("复制到 Word 的 HTML", () => {
  it("是带默认样式表的完整文档，段落映射到「正文」", async () => {
    const html = await buildWordHtml(copiedHtml("# 标题\n\n第一段\n\n第二段 **粗体**\n"));
    expect(html.startsWith(`<html><head><meta charset="utf-8"><style>${WORD_STYLE}</style></head><body>`)).toBe(true);
    const b = body(html);
    expect(b.querySelector("h1")?.textContent).toBe("标题");
    const ps = [...b.querySelectorAll("p")];
    expect(ps.map((p) => p.textContent)).toEqual(["第一段", "第二段 粗体"]);
    expect(ps.every((p) => p.className === "MsoNormal")).toBe(true);
    expect(b.querySelector("strong")?.textContent).toBe("粗体");
  });

  it("不带编辑器的属性与字体、字号、颜色", async () => {
    const html = await buildWordHtml(copiedHtml("## 标题\n\n正文 [链接](https://a.com) [锚点](#标题)\n"));
    expect(html).not.toMatch(/sourceline|data-|contenteditable|\sid=|font-size|font-family|color:/);
    const b = body(html);
    expect(b.querySelector("a")?.getAttribute("href")).toBe("https://a.com");
    // 去掉 id 后文档内锚点失效，只留文字
    expect(b.querySelectorAll("a")).toHaveLength(1);
    expect(b.textContent).toContain("锚点");
  });

  it("表格加边框与单元格边距，保留对齐，表头加粗", async () => {
    const b = body(await buildWordHtml(copiedHtml("| 左 | 中 |\n|:--|:-:|\n| a | b |\n")));
    expect(b.querySelector(".table-scroll-wrapper, div")).toBeNull();
    const table = b.querySelector("table")!;
    expect(table.getAttribute("border")).toBe("1");
    expect(b.querySelector("th")?.getAttribute("style")).toBe("padding:0 5.4pt;text-align:left;font-weight:bold");
    expect(b.querySelectorAll("td")[1]?.getAttribute("style")).toBe("padding:0 5.4pt;text-align:center");
  });

  it("任务列表的复选框换成 ☐ / ☑", async () => {
    const b = body(await buildWordHtml(copiedHtml("- [ ] 待办\n- [x] 完成\n")));
    expect(b.querySelector("input, span")).toBeNull();
    expect([...b.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["☐ 待办", "☑ 完成"]);
  });

  it("提示块、折叠块、脚注变成段落，frontmatter 不复制", async () => {
    const md = "---\ntitle: x\n---\n\n正文[^1]\n\n> [!NOTE]\n> 提示\n\n<details>\n<summary>摘要</summary>\n\n内容\n\n</details>\n\n[^1]: 脚注内容\n";
    const b = body(await buildWordHtml(copiedHtml(md)));
    expect(b.textContent).not.toContain("title: x");
    expect(b.querySelector("details, summary, dl, div")).toBeNull();
    const quote = b.querySelector("blockquote")!;
    expect(quote.querySelector("b")?.textContent).toBe("NOTE");
    expect(quote.textContent).toContain("提示");
    expect([...b.querySelectorAll("b")].map((x) => x.textContent)).toContain("摘要");
    expect(b.querySelector("p sup")?.textContent).toBe("1");
    expect([...b.querySelectorAll("p")].some((p) => p.textContent === "1 脚注内容")).toBe(true);
  });

  it("本地图片内联为 data:，网络图片保留地址", async () => {
    const md = "![本地](images/a.png)\n\n![网络](https://example.com/b.png)\n";
    const asked: string[] = [];
    const b = body(await buildWordHtml(copiedHtml(md), { embedImage: async (src) => (asked.push(src), "data:image/png;base64,QUJD") }));
    expect(asked).toEqual(["images/a.png"]);
    const imgs = [...b.querySelectorAll("img")];
    expect(imgs.map((i) => i.getAttribute("src"))).toEqual(["data:image/png;base64,QUJD", "https://example.com/b.png"]);
    expect(b.querySelector("figure")).toBeNull();
    expect(imgs[0]!.parentElement?.className).toBe("MsoNormal");
  });

  it("取不到或超过总大小上限的图片保留原地址", async () => {
    const md = "![a](a.png)\n\n![b](b.png)\n\n![c](c.png)\n";
    const big = "data:image/png;base64," + "A".repeat(MAX_EMBED_CHARS - 100);
    const b = body(await buildWordHtml(copiedHtml(md), { embedImage: async (src) => (src === "a.png" ? null : big) }));
    expect([...b.querySelectorAll("img")].map((i) => (i.getAttribute("src")!.startsWith("data:") ? "data" : i.getAttribute("src")))).toEqual([
      "a.png",
      "data",
      "c.png",
    ]);
  });
});
