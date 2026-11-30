// Go 服务返回的错误 → 界面文案（PRD F12）。
// Go 侧的错误是给日志看的（带包名前缀，只有中文），直接显示在提示条里既不好懂，英文界面下也是中文。
// 这里把已知的错误换成界面文案；系统错误按常见原因归类；其余的原样显示（去掉包名前缀），便于排查。
// errors.test.ts 检查 KNOWN 里的每条错误在 Go 源码中仍然存在。
import { t } from "./i18n";

/** Go 侧错误原文 → 界面文案（函数：语言在页面取到设置后才锁定）。 */
export const KNOWN: ReadonlyArray<readonly [string, () => string]> = [
  ["assets: 不是图片", () => t("不是图片文件")],
  ["assets: 文件太大", () => t("图片太大")],
  ["assets: 路径不是本窗口拖入的", () => t("拖入已过期，请重新拖入")],
  ["assets: 只能加载 http(s) 图片", () => t("只能加载 http(s) 地址的图片")],
  ["assets: 不能加载本机或内网地址的图片", () => t("不能加载本机或内网地址的图片")],
  ["assets: 重定向太多", () => t("重定向次数太多")],
  ["assets: 自定义目录必须在文档目录之内", () => t("「设置 › 编辑」里的自定义图片目录不在文档目录之内，请修改。")],
  ["export: 导出页面载入超时", () => t("导出页面载入超时")],
];

const NEED_SAVE = "assets: 未命名文档请先保存再粘贴图片";

/** 错误原文（mygo 以 CallError 拒绝，message 是 Go 的 err.Error()）。 */
export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** 未命名文档粘贴、拖入图片（F6.4）：界面改为提示先保存。 */
export function isNeedSave(err: unknown): boolean {
  return errorMessage(err).includes(NEED_SAVE);
}

/** 给用户看的错误说明。 */
export function errorText(err: unknown): string {
  const msg = errorMessage(err);
  for (const [k, text] of KNOWN) if (msg.includes(k)) return text();
  const http = /assets: HTTP (\d+)/.exec(msg);
  if (http) return t("服务器返回 HTTP {code}", { code: http[1]! });
  if (/permission denied|access is denied|operation not permitted/i.test(msg)) return t("没有权限写入或读取这个位置");
  if (/no space left|not enough space/i.test(msg)) return t("磁盘空间不足");
  if (/no such host|connection refused|i\/o timeout|Client\.Timeout|network is unreachable|dial tcp/i.test(msg)) return t("网络连接失败");
  return msg.replace(/^(?:assets|export|session|links): /, "");
}
