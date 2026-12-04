// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { WysiwygEditor } from "./wysiwyg";
import { dirOf, findMarkdownImageRefs, needsImport, notePaste, refKind, rewriteMarkdownRefs } from "./pasteAssets";

const editors: WysiwygEditor[] = [];

afterEach(() => {
  for (const ed of editors.splice(0)) ed.editor.destroy();
  document.body.innerHTML = "";
});

function make(text: string) {
  const el = document.createElement("div");
  document.body.appendChild(el);
  const ed = new WysiwygEditor({ element: el, text, editable: true });
  editors.push(ed);
  return ed;
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("粘贴引用的分类", () => {
  it("dirOf", () => {
    expect(dirOf("/a/b/c.md")).toBe("/a/b");
    expect(dirOf("C:\\x\\y.md")).toBe("C:\\x");
    expect(dirOf("c.md")).toBe("");
    expect(dirOf(null)).toBe("");
  });

  it("refKind", () => {
    expect(refKind("assets/x.png")).toBe("relative");
    expect(refKind("../x.png")).toBe("relative");
    expect(refKind("/Users/me/x.png")).toBe("absolute");
    expect(refKind("C:\\pics\\x.png")).toBe("absolute");
    expect(refKind("c:/pics/x.png")).toBe("absolute");
    expect(refKind("\\\\server\\share\\x.png")).toBe("absolute");
    expect(refKind("file:///Users/me/x.png")).toBe("absolute");
    expect(refKind("lmasset://localhost/tok/assets%2Fx.png")).toBe("absolute");
    expect(refKind("http://lmasset.localhost/tok/x.png")).toBe("absolute");
    expect(refKind("https://example.com/x.png")).toBe("other");
    expect(refKind("data:image/png;base64,AAA")).toBe("other");
    expect(refKind("#anchor")).toBe("other");
    expect(refKind("")).toBe("other");
  });

  it("needsImport：相对路径只在来源文档已知且不在同一目录时导入", () => {
    expect(needsImport("assets/x.png", "/src/a.md", "/dst")).toBe(true);
    expect(needsImport("assets/x.png", "/dst/a.md", "/dst")).toBe(false);
    expect(needsImport("assets/x.png", "", "/dst")).toBe(false);
    expect(needsImport("/abs/x.png", "", "/dst")).toBe(true);
    expect(needsImport("https://x/y.png", "/src/a.md", "/dst")).toBe(false);
  });
});

describe("Markdown 文本里的图片引用", () => {
  const text = [
    "![a](assets/x.png)",
    '![b](<my pic.png> "标题")',
    '<img alt="c" src="a b.png">',
    "![d](https://example.com/y.png)",
    "![e](a(1).png)",
    "[不是图片](assets/x.png)",
    "![f](`assets/x.png`)",
  ].join("\n");

  it("找出行内图片与 <img>", () => {
    expect(findMarkdownImageRefs(text).map((s) => s.ref)).toEqual([
      "assets/x.png",
      "my pic.png",
      "a b.png",
      "https://example.com/y.png",
      "a(1).png",
      "`assets/x.png`",
    ]);
  });

  it("按映射改写，空格写成 %20，<…> 与引号里的保持原样", () => {
    const spans = findMarkdownImageRefs(text);
    const map = new Map([
      ["assets/x.png", "assets/new one.png"],
      ["my pic.png", "assets/my pic.png"],
      ["a b.png", "assets/a b.png"],
    ]);
    const out = rewriteMarkdownRefs(text, spans, map).split("\n");
    expect(out[0]).toBe("![a](assets/new%20one.png)");
    expect(out[1]).toBe('![b](<assets/my pic.png> "标题")');
    expect(out[2]).toBe('<img alt="c" src="assets/a b.png">');
    expect(out[3]).toBe("![d](https://example.com/y.png)");
    expect(out[5]).toBe("[不是图片](assets/x.png)");
  });
});

describe("所见即所得：粘贴后导入图片（pasteAssets）", () => {
  function insertImage(ed: WysiwygEditor, src: string) {
    const { view } = ed.editor;
    const node = view.state.schema.nodes.image!.create({ src, alt: "" });
    view.dispatch(view.state.tr.replaceSelectionWith(node).setMeta("paste", true));
  }
  function srcs(ed: WysiwygEditor) {
    const out: string[] = [];
    ed.doc.descendants((n) => {
      if (typeof n.attrs.src === "string") out.push(n.attrs.src);
    });
    return out;
  }

  it("改写新插入的图片，不动文档里原有的同名引用", async () => {
    const ed = make("![old](assets/x.png)\n\n正文\n");
    ed.editor.commands.setTextSelection(ed.doc.content.size - 1);
    const importRefs = vi.fn(async (refs: string[]) => refs.map((r) => (r === "assets/x.png" ? "assets/x-2.png" : "")));
    notePaste({ srcDoc: "/src/a.md", curDir: "/dst", importRefs });
    insertImage(ed, "assets/x.png");
    await flush();
    expect(importRefs).toHaveBeenCalledWith(["assets/x.png"]);
    expect(srcs(ed)).toEqual(["assets/x.png", "assets/x-2.png"]);
  });

  it("同一目录内的粘贴、网络图片：不调用导入", async () => {
    const ed = make("正文\n");
    const importRefs = vi.fn(async (refs: string[]) => refs.map(() => "x"));
    notePaste({ srcDoc: "/dst/a.md", curDir: "/dst", importRefs });
    insertImage(ed, "assets/x.png");
    notePaste({ srcDoc: "/src/a.md", curDir: "/dst", importRefs });
    insertImage(ed, "https://example.com/y.png");
    await flush();
    expect(importRefs).not.toHaveBeenCalled();
  });

  it("只处理粘贴后的第一个改动，之后的编辑不受影响", async () => {
    const ed = make("正文\n");
    const importRefs = vi.fn(async (refs: string[]) => refs.map(() => "assets/copied.png"));
    notePaste({ srcDoc: "", curDir: "/dst", importRefs });
    ed.editor.commands.insertContent("文字");
    insertImage(ed, "/abs/x.png");
    await flush();
    expect(importRefs).not.toHaveBeenCalled();
    expect(srcs(ed)).toEqual(["/abs/x.png"]);
  });

  it("导入期间图片被删掉：不报错、不改别的节点", async () => {
    const ed = make("正文\n");
    let resolve!: (v: string[]) => void;
    notePaste({ srcDoc: "", curDir: "/dst", importRefs: () => new Promise((r) => (resolve = r)) });
    insertImage(ed, "/abs/x.png");
    await Promise.resolve(); // 导入在微任务里开始
    const pos = ed.editor.state.selection.from - 1;
    ed.editor.view.dispatch(ed.editor.state.tr.delete(pos, pos + 1));
    resolve(["assets/x.png"]);
    await flush();
    expect(srcs(ed)).toEqual([]);
  });

  it("改写不进撤销历史：撤销一次就撤掉整个粘贴", async () => {
    const ed = make("正文\n");
    ed.editor.commands.setTextSelection(ed.doc.content.size - 1);
    notePaste({ srcDoc: "", curDir: "/dst", importRefs: async () => ["assets/x.png"] });
    insertImage(ed, "/abs/x.png");
    await flush();
    expect(srcs(ed)).toEqual(["assets/x.png"]);
    ed.editor.commands.undo();
    expect(srcs(ed)).toEqual([]);
  });

  it("导入失败：交给 onError", async () => {
    const ed = make("正文\n");
    const onError = vi.fn();
    notePaste({ srcDoc: "", curDir: "/dst", importRefs: async () => Promise.reject(new Error("boom")), onError });
    insertImage(ed, "/abs/x.png");
    await flush();
    expect(onError).toHaveBeenCalled();
    expect(srcs(ed)).toEqual(["/abs/x.png"]);
  });
});
