// 从预览 / 所见即所得复制时，给 Word 等文字处理软件准备一份 HTML（editor/wordClipboard.ts），交给 Go 侧
// 替换系统剪贴板里的 public.html（internal/richclip）。
//
// 必须在 ProseMirror 写完剪贴板之后（copy / cut 的冒泡阶段）取它写入的 HTML 与纯文本；替换是异步的，
// Go 侧核对纯文本，剪贴板已被别处覆盖时不动。只有 macOS 需要替换，其他平台第一次调用后就不再调用。
import { buildWordHtml } from "../editor/wordClipboard";
import { host } from "../host";
import { toDataURL } from "./exportHtml";

let unsupported = false;
let seq = 0;

const ASSET_URL = /^(lmasset:|http:\/\/lmasset\.localhost\/)/i;

/** 本地图片（相对路径、绝对路径、lmasset 地址）→ data: 地址。 */
async function embedImage(src: string): Promise<string | null> {
  const url = ASSET_URL.test(src) ? src : host.mediaURL(src);
  if (!url || (url === src && !ASSET_URL.test(src))) return null;
  return toDataURL(url);
}

/**
 * 在 copy / cut 的冒泡阶段调用，dt 是 ProseMirror 刚写过的 clipboardData。没有 HTML 或纯文本为空
 * （例如只选中一张图片）时不替换：Go 侧靠纯文本确认剪贴板里还是这次复制的内容。
 */
export function afterRichCopy(dt: DataTransfer): Promise<void> {
  if (unsupported) return Promise.resolve();
  const html = dt.getData("text/html");
  const text = dt.getData("text/plain");
  if (!html || !text.trim()) return Promise.resolve();
  const id = ++seq;
  return (async () => {
    try {
      const word = await buildWordHtml(html, { embedImage });
      if (id !== seq) return; // 准备期间又复制了别的
      if (!(await host.replaceClipboardHTML(word, text))) unsupported = true;
    } catch (err) {
      console.warn("[litemd] 替换剪贴板 HTML 失败", err);
    }
  })();
}

/** 测试用：恢复初始状态。 */
export function resetWordCopy(): void {
  unsupported = false;
  seq = 0;
}
