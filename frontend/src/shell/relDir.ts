// 粘贴图片的「自定义相对路径」校验（PRD F6.3）。与 Go 侧 internal/localpath 的 RelDirInside 同一规则：
// 不能为空、不能以分隔符或盘符开头、按 .. 回退时不能走出文档目录，也不能含 Windows 不允许出现在文件名里的
// 字符和控制字符。/ 与 \ 都算分隔符。Go 侧对不合法的值一律改回默认，所以设置页不保存它们。

export function relDirInside(rel: string): boolean {
  if (rel.trim() === "" || rel[0] === "/" || rel[0] === "\\" || /[<>:"|?*]/.test(rel)) return false;
  if ([...rel].some((c) => c < " " || c === "\u007f")) return false; // 控制字符
  let depth = 0;
  for (const part of rel.split(/[\\/]/)) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (--depth < 0) return false;
    } else depth++;
  }
  return true;
}
