//go:build !darwin

package richclip

// 只有 macOS 的 WKWebView 会给复制的 HTML 补内联样式；其他平台不替换。
func replace(string, string) (bool, error) { return false, ErrUnsupported }
