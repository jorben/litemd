import { afterEach, describe, expect, it } from "vitest";
import { realHost } from "../../../host";
import { resolveImageSrc } from "./resolveMediaPath";

// 行内图片（ImageNodeView）的地址解析：LiteMd 没有绑定 hostDocument，相对路径交给 Go 侧按文档目录解析
describe("resolveImageSrc（行内图片）", () => {
  const base = "lmasset://localhost/tok/";
  realHost.info = { assetBase: base } as typeof realHost.info;
  afterEach(() => {
    realHost.info = { assetBase: base } as typeof realHost.info;
  });
  const noDoc = () => null;

  it("相对路径在没有文档路径时转成 lmasset 地址（与块级图片一致）", async () => {
    expect(await resolveImageSrc("assets/image-1.png", noDoc)).toBe(base + encodeURIComponent("assets/image-1.png"));
    expect(await resolveImageSrc("./a%20b.png", noDoc)).toBe(base + encodeURIComponent("./a b.png"));
  });
  it("有文档路径时按文档目录拼成绝对路径", async () => {
    expect(await resolveImageSrc("assets/x.png", () => "/doc/dir/a.md")).toBe(base + encodeURIComponent("/doc/dir/assets/x.png"));
  });
  it("网络地址原样返回，其他协议拒绝", async () => {
    expect(await resolveImageSrc("https://e.com/a.png", noDoc)).toBe("https://e.com/a.png");
    expect(await resolveImageSrc("file:///etc/passwd", noDoc)).toBe("");
  });
});
