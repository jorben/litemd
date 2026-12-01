// @vitest-environment node
import { describe, expect, it } from "vitest";
import { parseMarkdownToMdast } from "../parser";
import { parseMarkdown, serializeMarkdown } from "../adapter";
import { testSchema } from "../testSchema";
import type { Alert } from "../types";

describe("remarkContainerAlert — parsing", () => {
  it.each([
    ["tip", "TIP"],
    ["note", "NOTE"],
    ["important", "IMPORTANT"],
    ["warning", "WARNING"],
    ["caution", "CAUTION"],
    ["TIP", "TIP"],
    ["Warning", "WARNING"],
  ] as const)("parses ::: %s into alert MDAST node (%s)", (keyword, expectedType) => {
    const md = `::: ${keyword}\nBody text.\n:::\n`;
    const mdast = parseMarkdownToMdast(md);
    expect(mdast.children).toHaveLength(1);
    const alert = mdast.children[0] as unknown as Alert;
    expect(alert.type).toBe("alert");
    expect(alert.alertType).toBe(expectedType);
    expect(alert.style).toBe("container");
    expect(alert.title).toBeUndefined();
    expect(alert.position?.start.line).toBe(1);
    expect(alert.position?.end.line).toBe(3);
    expect(alert.children).toHaveLength(1);
    expect(alert.children[0].type).toBe("paragraph");
  });

  it("supports no space between colons and keyword (:::tip)", () => {
    const md = ":::tip\nCompact syntax.\n:::\n";
    const mdast = parseMarkdownToMdast(md);
    const alert = mdast.children[0] as unknown as Alert;
    expect(alert.type).toBe("alert");
    expect(alert.alertType).toBe("TIP");
    expect(alert.style).toBe("container");
    expect(alert.title).toBeUndefined();
  });

  it("parses optional custom title and preserves inline markdown", () => {
    const md = "::: warning `opencode.jsonc` 中已有的 `vmark` 条目优先  \n正文内容。\n:::\n";
    const mdast = parseMarkdownToMdast(md);
    const alert = mdast.children[0] as unknown as Alert;
    expect(alert.type).toBe("alert");
    expect(alert.alertType).toBe("WARNING");
    expect(alert.title).toBe("`opencode.jsonc` 中已有的 `vmark` 条目优先");
  });

  it.each([
    "::: info\nInfo block\n:::\n",
    "::: danger\nDanger block\n:::\n",
    "::: details\nDetails block\n:::\n",
    "::: custom\nCustom block\n:::\n",
    "::: tips\nPlural keyword\n:::\n",
    "::: note-extra\nHyphenated keyword\n:::\n",
  ])("leaves unsupported container syntax untouched as paragraph: %s", (md) => {
    const mdast = parseMarkdownToMdast(md);
    expect(mdast.children[0].type).toBe("paragraph");
  });

  it("backtracks cleanly on unclosed container without swallowing following blocks", () => {
    const md = "Before.\n\n::: tip\nUnclosed body.\n\nAfter.\n";
    const mdast = parseMarkdownToMdast(md);
    expect(mdast.children.map((c) => c.type)).toEqual(["paragraph", "paragraph", "paragraph"]);
  });

  it("does not break preceding paragraph if unclosed container follows directly", () => {
    const md = "Line one\n::: tip\nUnclosed line\n";
    const mdast = parseMarkdownToMdast(md);
    expect(mdast.children).toHaveLength(1);
    expect(mdast.children[0].type).toBe("paragraph");
  });

  it("interrupts a preceding paragraph when properly closed", () => {
    const md = "Preceding paragraph\n::: tip\nInside tip\n:::\n";
    const mdast = parseMarkdownToMdast(md);
    expect(mdast.children.map((c) => c.type)).toEqual(["paragraph", "alert"]);
  });

  it("handles rich body: multiple paragraphs, tight list right before closer, and headings", () => {
    const md = [
      "::: tip 查找二进制文件路径",
      "第一段：",
      "- macOS：`which litemd`",
      "- Linux：`/usr/bin/litemd`",
      ":::",
      "",
    ].join("\n");
    const mdast = parseMarkdownToMdast(md);
    expect(mdast.children).toHaveLength(1);
    const alert = mdast.children[0] as unknown as Alert;
    expect(alert.type).toBe("alert");
    expect(alert.children.map((c) => c.type)).toEqual(["paragraph", "list"]);
    expect(alert.position?.start.line).toBe(1);
    expect(alert.position?.end.line).toBe(5);
  });

  it("does not prematurely close on ::: inside a fenced code block", () => {
    const md = [
      "::: tip 示例",
      "```markdown",
      "::: tip",
      "demo",
      ":::",
      "```",
      "After code.",
      ":::",
      "",
    ].join("\n");
    const mdast = parseMarkdownToMdast(md);
    expect(mdast.children).toHaveLength(1);
    const alert = mdast.children[0] as unknown as Alert;
    expect(alert.type).toBe("alert");
    expect(alert.children.map((c) => c.type)).toEqual(["code", "paragraph"]);
    expect((alert.children[0] as { value: string }).value).toBe("::: tip\ndemo\n:::");
  });

  it("ignores ::: tip inside a top-level fenced code block or 4-space indented code", () => {
    const fenced = "```markdown\n::: tip\nnot an alert\n:::\n```\n";
    expect(parseMarkdownToMdast(fenced).children.map((c) => c.type)).toEqual(["code"]);

    const indented = "    ::: tip\n    not an alert\n    :::\n";
    expect(parseMarkdownToMdast(indented).children.map((c) => c.type)).toEqual(["code"]);
  });

  it("handles empty body and leading/trailing blank lines", () => {
    const empty = "::: note\n:::\n";
    const emptyAlert = parseMarkdownToMdast(empty).children[0] as unknown as Alert;
    expect(emptyAlert.type).toBe("alert");
    expect(emptyAlert.children).toHaveLength(0);

    const padded = "::: note\n\nBody.\n\n:::\n";
    const paddedAlert = parseMarkdownToMdast(padded).children[0] as unknown as Alert;
    expect(paddedAlert.type).toBe("alert");
    expect(paddedAlert.children).toHaveLength(1);
    expect(paddedAlert.children[0].position?.start.line).toBe(3);
  });

  it("handles CRLF line endings", () => {
    const md = "::: caution Danger\r\nLine 1\r\n\r\nLine 2\r\n:::\r\n";
    const mdast = parseMarkdownToMdast(md);
    const alert = mdast.children[0] as unknown as Alert;
    expect(alert.type).toBe("alert");
    expect(alert.alertType).toBe("CAUTION");
    expect(alert.title).toBe("Danger");
    expect(alert.children).toHaveLength(2);
  });

  it("supports nesting inside blockquotes, lists, details, and other container alerts", () => {
    const inQuote = "> ::: tip\n> Quoted tip.\n> :::\n";
    const qMdast = parseMarkdownToMdast(inQuote);
    expect(qMdast.children[0].type).toBe("blockquote");
    expect((qMdast.children[0] as { children: Alert[] }).children[0].type).toBe("alert");

    const inDetails = "<details>\n<summary>More</summary>\n\n::: important\nInside details.\n:::\n\n</details>\n";
    const dMdast = parseMarkdownToMdast(inDetails);
    expect(dMdast.children[0].type).toBe("details");
    expect((dMdast.children[0] as { children: Alert[] }).children[0].type).toBe("alert");

    const nestedLongFence = ":::: warning Outer\n::: tip Inner\nNested body.\n:::\n::::\n";
    const nMdast = parseMarkdownToMdast(nestedLongFence);
    const outer = nMdast.children[0] as unknown as Alert;
    expect(outer.type).toBe("alert");
    expect(outer.alertType).toBe("WARNING");
    expect(outer.fenceLength).toBe(4);
    const inner = outer.children[0] as unknown as Alert;
    expect(inner.type).toBe("alert");
    expect(inner.alertType).toBe("TIP");
    expect(inner.title).toBe("Inner");
  });
});

describe("remarkContainerAlert — ProseMirror & roundtrip serialization", () => {
  it("preserves container syntax, type, and title across parse → PM → serialize", () => {
    const md = [
      "::: tip 推荐工作流",
      "先预览，再按需切换编辑模式。",
      ":::",
      "",
      "::: caution",
      "此操作不可撤销。",
      ":::",
      "",
    ].join("\n");

    const doc = parseMarkdown(testSchema, md);
    expect(doc.childCount).toBe(2);
    expect(doc.child(0).type.name).toBe("alertBlock");
    expect(doc.child(0).attrs).toMatchObject({
      alertType: "TIP",
      alertStyle: "container",
      title: "推荐工作流",
    });
    expect(doc.child(1).attrs).toMatchObject({
      alertType: "CAUTION",
      alertStyle: "container",
      title: null,
    });

    const out = serializeMarkdown(testSchema, doc);
    expect(out).toBe(md);
  });

  it("keeps GitHub alert syntax (> [!TIP]) separate from container syntax (::: tip)", () => {
    const md = "> [!TIP]\n>\n> GitHub tip.\n\n::: tip\nContainer tip.\n:::\n";
    const doc = parseMarkdown(testSchema, md);
    expect(doc.child(0).attrs.alertStyle).toBeNull();
    expect(doc.child(1).attrs.alertStyle).toBe("container");

    const out = serializeMarkdown(testSchema, doc);
    expect(out).toContain("> [!TIP]");
    expect(out).toContain("::: tip\nContainer tip.\n:::");
  });

  it("serializes nested container alerts with a longer outer fence", () => {
    const md = ":::: warning Outer\n::: tip Inner\nNested body.\n:::\n::::\n";
    const doc = parseMarkdown(testSchema, md);
    const out = serializeMarkdown(testSchema, doc);
    expect(out).toBe(md);
    // Re-parse verifies semantic stability
    const reparsed = parseMarkdown(testSchema, out);
    expect(reparsed.eq(doc)).toBe(true);
  });
});
