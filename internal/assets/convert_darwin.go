package assets

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"time"
)

// platformConvert 用系统自带的 sips 把 TIFF / HEIC 转成 PNG / JPEG（from、to 是扩展名）。
// 转换失败（文件损坏、系统不认得）时返回 ErrNotImage。
func platformConvert(data []byte, from, to string) ([]byte, error) {
	dir, err := os.MkdirTemp("", "litemd-image-")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(dir)
	in, out := filepath.Join(dir, "in"+from), filepath.Join(dir, "out"+to)
	if err := os.WriteFile(in, data, 0o600); err != nil {
		return nil, err
	}
	format := "png"
	if to == ".jpg" {
		format = "jpeg"
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if err := exec.CommandContext(ctx, "/usr/bin/sips", "-s", "format", format, in, "--out", out).Run(); err != nil {
		return nil, ErrNotImage
	}
	b, err := os.ReadFile(out)
	if err != nil {
		return nil, ErrNotImage
	}
	return b, nil
}
