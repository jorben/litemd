// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { TextSelection } from "@tiptap/pm/state";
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

  it("does not open alert type menu in Preview (read-only) mode", () => {
    const { ed, host } = makeEditor("::: tip\nPreview only.\n:::\n", false);
    try {
      const titleEl = host.querySelector<HTMLElement>(".alert-title")!;
      titleEl.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      const menu = document.querySelector<HTMLElement>(".alert-type-menu");
      expect(menu === null || menu.style.display === "none").toBe(true);
    } finally {
      ed.destroy();
      host.remove();
    }
  });

  it("switches container alert type via title menu while preserving custom title and ::: syntax", () => {
    const original = "::: tip 自定义标题\n提示内容。\n:::\n";
    const { ed, host } = makeEditor(original, true);
    try {
      const titleEl = host.querySelector<HTMLElement>(".alert-title")!;
      titleEl.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));

      const menu = document.querySelector<HTMLElement>(".alert-type-menu");
      expect(menu).not.toBeNull();
      expect(menu!.style.display).toBe("flex");

      const items = [...menu!.querySelectorAll<HTMLButtonElement>(".alert-type-menu-item")];
      expect(items.map((i) => i.dataset.alertType)).toEqual([
        "NOTE",
        "TIP",
        "IMPORTANT",
        "WARNING",
        "CAUTION",
      ]);
      expect(items.find((i) => i.dataset.alertType === "TIP")?.getAttribute("aria-checked")).toBe("true");

      // Switch to WARNING
      const warnBtn = items.find((i) => i.dataset.alertType === "WARNING")!;
      warnBtn.click();

      expect(menu!.style.display).toBe("none");
      const block = host.querySelector<HTMLElement>(".alert-block")!;
      expect(block.classList.contains("alert-warning")).toBe(true);
      expect(block.getAttribute("data-alert-type")).toBe("WARNING");
      expect(block.getAttribute("data-alert-style")).toBe("container");
      expect(block.getAttribute("data-alert-title")).toBe("自定义标题");
      expect(ed.peek().text).toBe("::: warning 自定义标题\n提示内容。\n:::\n");

      // Undo reverts byte-identically to original
      ed.editor.commands.undo();
      expect(ed.peek().text).toBe(original);
    } finally {
      ed.destroy();
      host.remove();
    }
  });

  it("switches GitHub blockquote alert type while preserving > [!TYPE] syntax", () => {
    const { ed, host } = makeEditor("> [!NOTE]\n> GitHub note.\n", true);
    try {
      const titleEl = host.querySelector<HTMLElement>(".alert-title")!;
      titleEl.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      const cautionBtn = document.querySelector<HTMLButtonElement>(
        '.alert-type-menu-item[data-alert-type="CAUTION"]',
      )!;
      cautionBtn.click();

      expect(host.querySelector(".alert-block")?.classList.contains("alert-caution")).toBe(true);
      expect(host.querySelector(".alert-title")?.textContent).toBe("CAUTION");
      expect(ed.serialize()).toContain("> [!CAUTION]");
      expect(ed.serialize()).not.toContain(":::");
    } finally {
      ed.destroy();
      host.remove();
    }
  });

  it("supports keyboard navigation, Escape, toggle, outside click, and auto-hide on Preview switch", () => {
    const { ed, host } = makeEditor("::: note\nBody.\n:::\n", true);
    try {
      const titleEl = host.querySelector<HTMLElement>(".alert-title")!;
      // Open & toggle closed by clicking title again
      titleEl.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      const menu = document.querySelector<HTMLElement>(".alert-type-menu")!;
      expect(menu.style.display).toBe("flex");
      titleEl.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      expect(menu.style.display).toBe("none");

      // Open & dismiss with Escape
      titleEl.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      expect(menu.style.display).toBe("flex");
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      expect(menu.style.display).toBe("none");

      // Open, move down once (NOTE -> TIP), press Enter to select
      titleEl.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      expect(ed.doc.child(0).attrs.alertType).toBe("TIP");
      expect(menu.style.display).toBe("none");

      // Open & auto-hide when switching to Preview mode
      host.querySelector<HTMLElement>(".alert-title")!.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true }),
      );
      expect(menu.style.display).toBe("flex");
      ed.setEditable(false);
      expect(menu.style.display).toBe("none");
    } finally {
      ed.destroy();
      host.remove();
    }
  });

  it("supports setAlertType command and targets the exact nested alert block on click", () => {
    const md = ":::: warning Outer\n::: tip Inner\nNested body.\n:::\n::::\n\nPlain paragraph.\n";
    const { ed, host } = makeEditor(md, true);
    try {
      // Click inner alert title → switches only inner alert
      const blocks = host.querySelectorAll<HTMLElement>(".alert-block");
      expect(blocks).toHaveLength(2);
      const innerTitle = blocks[1]!.querySelector<HTMLElement>(".alert-title")!;
      innerTitle.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      document.querySelector<HTMLButtonElement>('.alert-type-menu-item[data-alert-type="IMPORTANT"]')!.click();

      expect(ed.doc.child(0).attrs.alertType).toBe("WARNING");
      expect(ed.doc.child(0).child(0).attrs.alertType).toBe("IMPORTANT");

      // Programmatic setAlertType inside inner alert
      const innerTextPos = 4; // inside outer(1) > inner(2) > paragraph(3) > text(4)
      ed.editor.view.dispatch(
        ed.editor.state.tr.setSelection(TextSelection.create(ed.editor.state.doc, innerTextPos)),
      );
      expect(ed.editor.commands.setAlertType("CAUTION")).toBe(true);
      expect(ed.doc.child(0).child(0).attrs.alertType).toBe("CAUTION");

      // Outside alertBlock: setAlertType returns false
      const plainPos = ed.doc.child(0).nodeSize + 2;
      ed.editor.view.dispatch(
        ed.editor.state.tr.setSelection(TextSelection.create(ed.editor.state.doc, plainPos)),
      );
      expect(ed.editor.commands.setAlertType("NOTE")).toBe(false);
    } finally {
      ed.destroy();
      host.remove();
    }
  });
});

describe("litemd aliases and ::: details in preview & WYSIWYG", () => {
  it.each([
    ["info", "NOTE", "alert-note", "INFO"],
    ["danger", "CAUTION", "alert-caution", "DANGER"],
  ] as const)("renders ::: %s with the %s style and its own title", (kw, type, cls, title) => {
    const { ed, host } = makeEditor(`::: ${kw}\nHello world.\n:::\n`, false);
    try {
      const block = host.querySelector<HTMLElement>(".alert-block");
      expect(block!.classList.contains(cls)).toBe(true);
      expect(block!.getAttribute("data-alert-type")).toBe(type);
      expect(block!.querySelector(".alert-title")?.textContent).toBe(title);
    } finally {
      ed.destroy();
      host.remove();
    }
  });

  it("switching an alias block's type drops the alias from title and file", () => {
    const { ed, host } = makeEditor("::: info\n正文\n:::\n", true);
    try {
      // 光标放进提示块的第一个段落（alertBlock 0 → paragraph 1 → 文字 2）
      ed.editor.view.dispatch(ed.editor.state.tr.setSelection(TextSelection.create(ed.editor.state.doc, 2)));
      expect(ed.editor.commands.setAlertType("WARNING")).toBe(true);
      expect(host.querySelector(".alert-title")?.textContent).toBe("WARNING");
      expect(ed.serialize()).toBe("::: warning\n正文\n:::\n");
    } finally {
      ed.destroy();
      host.remove();
    }
  });

  it("renders ::: details as a collapsible block", () => {
    const { ed, host } = makeEditor("::: details 点我展开\n折叠内容\n:::\n\n::: details\n无标题\n:::\n", false);
    try {
      const blocks = host.querySelectorAll<HTMLElement>("details.details-block");
      expect(blocks).toHaveLength(2);
      expect(blocks[0]!.querySelector("summary")?.textContent).toBe("点我展开");
      expect(blocks[0]!.textContent).toContain("折叠内容");
      expect(blocks[1]!.querySelector("summary")?.textContent).toBe("Details");
    } finally {
      ed.destroy();
      host.remove();
    }
  });

  it("keeps ::: info and ::: details byte-for-byte when editing elsewhere", () => {
    const original = "开头。\n\n::: info 说明\n内容。\n:::\n\n::: details 展开\n隐藏。\n:::\n";
    const { ed, host } = makeEditor(original, true);
    try {
      ed.editor.view.dispatch(ed.editor.state.tr.insertText("改", 1));
      expect(ed.serialize()).toBe(original.replace("开头。", "改开头。"));
    } finally {
      ed.destroy();
      host.remove();
    }
  });
});
