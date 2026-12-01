// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { WysiwygEditor } from "./wysiwyg";

function makeEditor(text: string, editable = false): { ed: WysiwygEditor; host: HTMLDivElement } {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const ed = new WysiwygEditor({ element: host, text, editable });
  return { ed, host };
}

describe("container alert blocks in preview & WYSIWYG", () => {
  it.each([
    ["tip", "TIP", "alert-tip"],
    ["note", "NOTE", "alert-note"],
    ["important", "IMPORTANT", "alert-important"],
    ["warning", "WARNING", "alert-warning"],
    ["caution", "CAUTION", "alert-caution"],
  ] as const)("renders ::: %s preview block with correct class and default title", (kw, type, cls) => {
    const { ed, host } = makeEditor(`::: ${kw}\nHello world.\n:::\n`, false);
    try {
      const block = host.querySelector<HTMLElement>(".alert-block");
      expect(block).not.toBeNull();
      expect(block!.classList.contains(cls)).toBe(true);
      expect(block!.getAttribute("data-alert-type")).toBe(type);
      expect(block!.getAttribute("data-alert-style")).toBe("container");
      expect(block!.querySelector(".alert-title")?.textContent).toBe(type);
      expect(block!.querySelector(".alert-content")?.textContent).toBe("Hello world.");
    } finally {
      ed.destroy();
      host.remove();
    }
  });

  it("renders custom title including safe inline code/emphasis formatting", () => {
    const md = "::: warning `opencode.jsonc` 中的 **vmark** 条目\n注意优先级。\n:::\n";
    const { ed, host } = makeEditor(md, false);
    try {
      const block = host.querySelector<HTMLElement>(".alert-block.alert-warning");
      expect(block).not.toBeNull();
      expect(block!.getAttribute("data-alert-title")).toBe("`opencode.jsonc` 中的 **vmark** 条目");
      const title = block!.querySelector(".alert-title");
      expect(title?.querySelector("code")?.textContent).toBe("opencode.jsonc");
      expect(title?.querySelector("strong")?.textContent).toBe("vmark");
      expect(title?.textContent).toBe("opencode.jsonc 中的 vmark 条目");
    } finally {
      ed.destroy();
      host.remove();
    }
  });

  it("preserves original ::: syntax when editing inside container alert or elsewhere", () => {
    const original = [
      "开头段落。",
      "",
      "::: tip 自定义标题",
      "原始提示内容。",
      ":::",
      "",
      "> [!NOTE]",
      "> GitHub 提示。",
      "",
    ].join("\n");

    const { ed, host } = makeEditor(original, true);
    try {
      // Unedited: byte-identical
      expect(ed.peek().text).toBe(original);

      // Edit inside the container alert body
      const alertNode = ed.doc.child(1);
      expect(alertNode.type.name).toBe("alertBlock");
      const insertPos = ed.doc.child(0).nodeSize + 2 + alertNode.child(0).content.size;
      ed.editor.view.dispatch(ed.editor.state.tr.insertText("补充", insertPos));

      const saved = ed.serialize();
      expect(saved).toBe([
        "开头段落。",
        "",
        "::: tip 自定义标题",
        "原始提示内容。补充",
        ":::",
        "",
        "> [!NOTE]",
        "> GitHub 提示。",
        "",
      ].join("\n"));
    } finally {
      ed.destroy();
      host.remove();
    }
  });

  it("keeps untouched ::: tip byte-identical when editing another paragraph", () => {
    const original = [
      ":::tip  自定义标题  ",
      "提示正文",
      ":::",
      "",
      "结尾段落。",
      "",
    ].join("\n");

    const { ed, host } = makeEditor(original, true);
    try {
      const paraPos = ed.doc.child(0).nodeSize + 1 + ed.doc.child(1).content.size;
      ed.editor.view.dispatch(ed.editor.state.tr.insertText("改", paraPos));
      const saved = ed.serialize();
      expect(saved).toBe([
        ":::tip  自定义标题  ",
        "提示正文",
        ":::",
        "",
        "结尾段落。改",
        "",
      ].join("\n"));
    } finally {
      ed.destroy();
      host.remove();
    }
  });
});
