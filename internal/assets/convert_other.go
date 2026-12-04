//go:build !darwin

package assets

// platformConvert：其他平台没有可靠的系统转换工具，TIFF / HEIC 按不支持的图片处理。
func platformConvert(_ []byte, _, _ string) ([]byte, error) {
	return nil, ErrNotImage
}
