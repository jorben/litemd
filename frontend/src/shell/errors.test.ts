import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { setSettings } from "../settings/store";
import { errorText, isNeedSave, KNOWN } from "./errors";
import { relDirInside } from "./relDir";

setSettings({ language: "zh-Hans" }); // 按中文界面断言（英文由 i18n.test.ts 检查覆盖）

const callError = (msg: string) => Object.assign(new Error(msg), { name: "CallError" }); // mygo 拒绝时的错误

describe("Go 侧错误的界面文案", () => {
  it("已知错误换成界面文案，不显示包名前缀", () => {
    expect(errorText(callError("assets: 文件太大"))).toBe("图片太大");
    expect(errorText(callError("assets: 自定义目录必须在文档目录之内"))).toContain("设置 › 编辑");
    expect(errorText(callError("assets: HTTP 404"))).toBe("服务器返回 HTTP 404");
    expect(errorText(callError("open /x/assets/a.png: permission denied"))).toBe("没有权限写入或读取这个位置");
    expect(errorText(callError('Get "https://example.com/a.png": dial tcp: lookup example.com: no such host'))).toBe("网络连接失败");
    expect(errorText(callError("export: 别的错误"))).toBe("别的错误");
    expect(errorText("plain")).toBe("plain");
    setSettings({ language: "en" });
    expect(errorText(callError("assets: 不是图片"))).toBe("Not an image file");
    setSettings({ language: "zh-Hans" });
  });
  it("识别未命名文档要先保存", () => {
    expect(isNeedSave(callError("assets: 未命名文档请先保存再粘贴图片"))).toBe(true);
    expect(isNeedSave(callError("assets: 不是图片"))).toBe(false);
  });
  it("映射的错误原文在 Go 源码里仍然存在", () => {
    const root = join(__dirname, "../../../internal");
    const go = ["assets/assets.go", "export/export.go"].map((f) => readFileSync(join(root, f), "utf8")).join("\n");
    for (const [msg] of KNOWN) expect(go, msg).toContain(`"${msg}"`);
    expect(go).toContain('"assets: 未命名文档请先保存再粘贴图片"');
  });
});

describe("自定义图片目录", () => {
  // 与 internal/localpath 的 TestRelDirInside 同一组用例
  it("必须留在文档目录之内", () => {
    for (const ok of ["images", "assets/img", "assets\\img", "./pics", "a/../b", "a/b/../../c", "图片", "my images"]) expect(relDirInside(ok), ok).toBe(true);
    for (const bad of ["", "  ", "..", "../img", "a/../../b", "..\\img", "/abs", "\\abs", "C:\\img", "C:img", "a:b", "a*b", "a?b", 'a"b', "a<b", "a|b", "a\tb"]) {
      expect(relDirInside(bad), bad).toBe(false);
    }
  });
});
