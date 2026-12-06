// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { realHost, setHost, type Host } from "../host";
import { afterRichCopy, resetWordCopy } from "./wordCopy";

let calls: Array<{ html: string; text: string }>;
let supported: boolean;

beforeEach(() => {
  calls = [];
  supported = true;
  resetWordCopy();
  setHost({
    ...realHost,
    mediaURL: (src: string) => (/^https?:/.test(src) ? src : ""),
    replaceClipboardHTML: async (html: string, text: string) => (calls.push({ html, text }), supported),
  } satisfies Host);
});
afterEach(() => setHost(realHost));

function clipboard(data: Record<string, string>): DataTransfer {
  return { getData: (t: string) => data[t] ?? "" } as DataTransfer;
}

describe("复制后替换剪贴板 HTML", () => {
  it("把 Word 版 HTML 与这次复制的纯文本交给 Go 侧", async () => {
    await afterRichCopy(clipboard({ "text/html": '<p sourceline="1">正文</p>', "text/plain": "正文" }));
    expect(calls).toHaveLength(1);
    expect(calls[0]!.text).toBe("正文");
    expect(calls[0]!.html).toContain('<p class="MsoNormal">正文</p>');
  });

  it("没有 HTML 或纯文本为空时不替换", async () => {
    await afterRichCopy(clipboard({ "text/plain": "只有文本" }));
    await afterRichCopy(clipboard({ "text/html": '<p><img src="a.png"></p>', "text/plain": " " }));
    expect(calls).toHaveLength(0);
  });

  it("平台不需要替换时，以后不再调用", async () => {
    supported = false;
    await afterRichCopy(clipboard({ "text/html": "<p>一</p>", "text/plain": "一" }));
    await afterRichCopy(clipboard({ "text/html": "<p>二</p>", "text/plain": "二" }));
    expect(calls.map((c) => c.text)).toEqual(["一"]);
  });

  it("准备期间又复制了别的，只替换最后一次", async () => {
    const first = afterRichCopy(clipboard({ "text/html": "<p>一</p>", "text/plain": "一" }));
    const second = afterRichCopy(clipboard({ "text/html": "<p>二</p>", "text/plain": "二" }));
    await Promise.all([first, second]);
    expect(calls.map((c) => c.text)).toEqual(["二"]);
  });
});
