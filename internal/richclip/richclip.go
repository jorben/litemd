// Package richclip 把系统剪贴板里刚由页面复制的 HTML 换成给 Word 等文字处理软件用的版本。
//
// 页面复制时，ProseMirror 用 clipboardData.setData("text/html") 写剪贴板。macOS 的 WKWebView 会先把这段
// HTML「清洗」一遍再写进 public.html：逐个块元素补上一串浏览器默认值的内联样式（font-size: medium、
// color: rgb(0, 0, 0)……）。粘贴到 Word 后，段落套上「普通(网站)」样式、13.5pt、段前段后 5pt，
// 不是目标文档的默认样式。页面没有办法绕过这一步，所以由 Go 侧在 WebKit 写完之后只替换 public.html：
// 同一剪贴板项里的其他表示（纯文本、WebKit 的同源数据——其中有原始 HTML 和来源文档路径）原样保留，
// LiteMd 之间的复制粘贴不受影响。
//
// 替换前核对剪贴板里的纯文本就是这次复制的内容，避免盖掉用户随后在别处复制的东西。
package richclip

import (
	"errors"
	"strings"
)

// ErrUnsupported 表示本平台不需要（或不支持）替换。
var ErrUnsupported = errors.New("richclip: unsupported platform")

// Replace 把剪贴板里这次复制的 HTML 换成 html；text 是这次复制写入的纯文本。
// 剪贴板已经不是这次复制的内容（或还没写好）时返回 false。须在主线程调用。
func Replace(html, text string) (bool, error) {
	return replace(html, text)
}

// sameText 比较剪贴板里的纯文本与这次复制的纯文本：忽略换行符风格、不换行空格与首尾空白
// （WebKit 写入时可能做这些改动）。
func sameText(a, b string) bool {
	norm := func(s string) string {
		s = strings.ReplaceAll(s, "\r\n", "\n")
		s = strings.ReplaceAll(s, "\u00a0", " ")
		return strings.TrimSpace(s)
	}
	return norm(a) == norm(b)
}
