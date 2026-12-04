package assets

import (
	"context"
	"encoding/base64"
	"errors"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

var png = []byte("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR")

func TestSniff(t *testing.T) {
	cases := []struct {
		head []byte
		ext  string
		ok   bool
	}{
		{png, ".png", true},
		{png, ".jpg", true}, // 扩展名不对但内容是图片：仍按图片提供
		{[]byte{0xFF, 0xD8, 0xFF, 0xE0}, ".jpg", true},
		{[]byte("GIF89a..."), ".gif", true},
		{[]byte("RIFF\x00\x00\x00\x00WEBPVP8 "), ".webp", true},
		{[]byte("<svg xmlns='http://www.w3.org/2000/svg'/>"), ".svg", true},
		{[]byte("<?xml version='1.0'?><svg/>"), ".SVG", true},
		{[]byte("#!/bin/sh\nrm -rf /"), ".png", false}, // 伪装成图片的脚本
		{png, ".txt", false},                           // 非图片扩展名一律拒绝
		{[]byte("hello"), ".md", false},
		{[]byte("<html><script>"), ".svg", false},
	}
	for _, c := range cases {
		if _, ok := Sniff(c.head, c.ext); ok != c.ok {
			t.Errorf("Sniff(%q, %s) = %v", c.head[:min(len(c.head), 12)], c.ext, ok)
		}
	}
}

// abs 把 /x/y 写成本机的绝对路径：Windows 上加盘符 C:。
func abs(p string) string {
	if runtime.GOOS == "windows" {
		return `C:` + filepath.FromSlash(p)
	}
	return p
}

func TestResolve(t *testing.T) {
	dir := abs("/docs/proj")
	cases := map[string]string{
		"./assets/a.png":            "/docs/proj/assets/a.png",
		"assets/a%20b.png":          "/docs/proj/assets/a b.png",
		"../images/x.png":           "/docs/images/x.png", // NF5：允许文档目录之外
		"/abs/y.png":                "/abs/y.png",         // Windows：当前盘的根，取文档目录的盘符
		"file:///abs/z.png":         "/abs/z.png",
		"https://example.com/a.png": "",
		"a.png?v=1#frag":            "/docs/proj/a.png",
	}
	for ref, want := range cases {
		if want != "" {
			want = abs(want)
		}
		if got := Resolve(dir, ref); got != want {
			t.Errorf("Resolve(%q) = %q, want %q", ref, got, want)
		}
	}
	if Resolve("", "a.png") != "" {
		t.Error("未命名文档没有目录，相对路径无法解析")
	}
}

// Windows：文档所在共享之外的 UNC 路径不解析（不连接远程主机），同一共享里的照常解析。
// 卷的判断见 localpath.TestForeignUNC（任何系统都跑）。
func TestResolveUNC(t *testing.T) {
	if runtime.GOOS != "windows" {
		t.Skip("UNC 路径只在 Windows 上存在")
	}
	cases := []struct{ dir, ref, want string }{
		{`\\srv\share\docs`, "img/a.png", `\\srv\share\docs\img\a.png`},
		{`\\srv\share\docs`, "//srv/share/b.png", `\\srv\share\b.png`},
		{`\\srv\share\docs`, "file://srv/share/b.png", `\\srv\share\b.png`},
		{`\\srv\share\docs`, "//evil.example/s/x.png", ""},
		{`C:\docs`, "//evil.example/s/x.png", ""},
		{`C:\docs`, `\\evil.example\s\x.png`, ""},
		{`C:\docs`, "file://evil.example/s/x.png", ""},
		{`C:\docs`, "file:////evil.example/s/x.png", ""},
		{"", "//evil.example/s/x.png", ""},
	}
	for _, c := range cases {
		if got := Resolve(c.dir, c.ref); got != c.want {
			t.Errorf("Resolve(%q, %q) = %q, want %q", c.dir, c.ref, got, c.want)
		}
	}
}

func TestSaveImage(t *testing.T) {
	dir := t.TempDir()
	doc := filepath.Join(dir, "notes.md")
	now := time.Date(2026, 11, 14, 2, 15, 30, 0, time.UTC)
	rel, err := SaveImage(doc, png, now, Rule{Kind: "assets"})
	if err != nil || rel != "assets/image-20261114-021530.png" {
		t.Fatalf("%q %v", rel, err)
	}
	rel2, _ := SaveImage(doc, png, now, Rule{Kind: "assets"})
	if rel2 != "assets/image-20261114-021530-2.png" {
		t.Fatalf("重名应加序号: %q", rel2)
	}
	if r, _ := SaveImage(doc, png, now, Rule{Kind: "named"}); r != "notes.assets/image-20261114-021530.png" {
		t.Fatalf("named: %q", r)
	}
	if r, _ := SaveImage(doc, png, now, Rule{Kind: "same"}); r != "image-20261114-021530.png" {
		t.Fatalf("same: %q", r)
	}
	if r, _ := SaveImage(doc, png, now, Rule{Kind: "custom", Custom: "pics/2026"}); r != "pics/2026/image-20261114-021530.png" {
		t.Fatalf("custom: %q", r)
	}
	if _, err := SaveImage(doc, png, now, Rule{Kind: "custom", Custom: "../outside"}); !errors.Is(err, ErrBadCustom) {
		t.Fatalf("自定义目录不能跑出文档目录: %v", err)
	}
	if r, _ := SaveImage(doc, png, now, Rule{Kind: "custom", Custom: `pics\win`}); r != "pics/win/image-20261114-021530.png" {
		t.Fatalf("自定义目录里的 \\ 按分隔符处理: %q", r)
	}
	if _, err := SaveImage("", png, now, Rule{}); !errors.Is(err, ErrNeedSave) {
		t.Fatalf("未命名文档: %v", err)
	}
	if _, err := SaveImage(doc, []byte("not an image"), now, Rule{}); !errors.Is(err, ErrNotImage) {
		t.Fatalf("非图片: %v", err)
	}
	if b, _ := os.ReadFile(filepath.Join(dir, "assets", "image-20261114-021530.png")); string(b) != string(png) {
		t.Fatal("写入内容不对")
	}
}

func TestRelTo(t *testing.T) {
	if r, _ := RelTo("/a/b/doc.md", "/a/c/file.pdf"); r != "../c/file.pdf" {
		t.Fatal(r)
	}
}

func TestIsPrivate(t *testing.T) {
	for _, s := range []string{"127.0.0.1", "::1", "10.1.2.3", "192.168.1.1", "172.16.0.1", "169.254.1.1", "fe80::1", "0.0.0.0", "fd00::1"} {
		if !IsPrivate(net.ParseIP(s)) {
			t.Errorf("%s 应视为内网", s)
		}
	}
	for _, s := range []string{"1.1.1.1", "2606:4700::1111"} {
		if IsPrivate(net.ParseIP(s)) {
			t.Errorf("%s 不是内网", s)
		}
	}
}

func TestFetchRejects(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.Write(png) }))
	defer srv.Close()
	ctx := context.Background()
	for _, u := range []string{srv.URL + "/a.png", "http://localhost/a.png", "http://127.0.0.1:1/a.png", "file:///etc/passwd", "javascript:alert(1)", "ftp://x/a.png"} {
		if _, _, err := Fetch(ctx, u); err == nil {
			t.Errorf("%s 应被拒绝", u)
		} else if strings.HasPrefix(u, "http") && !errors.Is(err, ErrPrivateAddr) {
			t.Errorf("%s: 期望内网拒绝，got %v", u, err)
		}
	}
}

func TestBase(t *testing.T) {
	if b := Base("tok"); !strings.HasSuffix(b, "/tok/") {
		t.Fatal(b)
	}
}

// 拖入路径必须是本窗口最近一次拖放登记过的，过期失效（第 7 节）。
func TestDropRegistry(t *testing.T) {
	w1, w2 := "w1", "w2"
	clock := time.Unix(1000, 0)
	now = func() time.Time { return clock }
	defer func() { now = time.Now }()
	recordDrop(w1, []string{"/x/a.png", "/x/b.pdf"})
	if !wasDropped(w1, "/x/a.png") || !wasDropped(w1, "/x/./b.pdf") {
		t.Fatal("登记过的路径应被接受")
	}
	if wasDropped(w2, "/x/a.png") {
		t.Fatal("其他窗口的拖放不能用")
	}
	if wasDropped(w1, "/etc/passwd") {
		t.Fatal("未拖入的路径不能用")
	}
	recordDrop(w1, []string{"/x/c.png"})
	if wasDropped(w1, "/x/a.png") {
		t.Fatal("只认最近一次拖放")
	}
	clock = clock.Add(DropTTL + time.Second)
	if wasDropped(w1, "/x/c.png") {
		t.Fatal("过期后失效")
	}
}

// 拖入的 SVG / ICO 没有 DetectExt 认得的文件头：按原扩展名核对内容后沿用原扩展名。
func TestSaveDroppedImage(t *testing.T) {
	dir := t.TempDir()
	doc := filepath.Join(dir, "notes.md")
	now := time.Date(2026, 11, 14, 2, 15, 30, 0, time.UTC)
	svg := []byte("<svg xmlns='http://www.w3.org/2000/svg'/>")
	ico := []byte{0, 0, 1, 0, 1, 0, 16, 16}
	cases := []struct {
		ext  string
		data []byte
		want string // 扩展名；空表示 ErrNotImage
	}{
		{".svg", svg, ".svg"},
		{".SVG", svg, ".svg"},
		{".ico", ico, ".ico"},
		{".ico", png, ".png"},                       // 内容是位图：按文件头
		{".svg", []byte("<html><script>"), ""},      // 内容不是 SVG
		{".png", ico, ""},                           // 只有 SVG / ICO 按原扩展名核对
		{".ico", []byte("#!/bin/sh\nrm -rf /"), ""}, // 伪装成图标的脚本
	}
	for _, c := range cases {
		rel, err := SaveDroppedImage(doc, c.ext, c.data, now, Rule{Kind: "assets"})
		if c.want == "" {
			if !errors.Is(err, ErrNotImage) {
				t.Errorf("SaveDroppedImage(%s, %q) = %q %v, want ErrNotImage", c.ext, c.data, rel, err)
			}
			continue
		}
		if err != nil || filepath.Ext(rel) != c.want {
			t.Errorf("SaveDroppedImage(%s, %q) = %q %v, want *%s", c.ext, c.data, rel, err, c.want)
			continue
		}
		if b, _ := os.ReadFile(filepath.Join(dir, filepath.FromSlash(rel))); string(b) != string(c.data) {
			t.Errorf("%s: 写入内容不对", rel)
		}
	}
	if _, err := SaveImage(doc, svg, now, Rule{}); !errors.Is(err, ErrNotImage) {
		t.Fatalf("粘贴的数据没有扩展名，SVG 不能落盘: %v", err)
	}
}

// 拖入一批文件时，一张坏图片不影响其他文件：它的结果为空字符串。
func TestImportDroppedSkipsBadImage(t *testing.T) {
	dir := t.TempDir()
	doc := filepath.Join(dir, "notes.md")
	write := func(name string, data []byte) string {
		p := filepath.Join(dir, "in", name)
		os.MkdirAll(filepath.Dir(p), 0o755)
		if err := os.WriteFile(p, data, 0o644); err != nil {
			t.Fatal(err)
		}
		return p
	}
	good := write("a.png", png)
	bad := write("b.png", []byte("not an image"))
	icon := write("c.ico", []byte{0, 0, 1, 0, 1, 0})
	pdf := write("d.pdf", []byte("%PDF"))
	missing := filepath.Join(dir, "in", "gone.svg")
	paths := []string{good, bad, icon, missing, pdf}
	w := "win"
	recordDrop(w, paths)
	defer func() { dropMu.Lock(); delete(drops, w); dropMu.Unlock() }()
	out, err := importDropped(w, doc, paths)
	if err != nil || len(out) != len(paths) {
		t.Fatalf("%q %v", out, err)
	}
	if !strings.HasPrefix(out[0], "assets/image-") || !strings.HasSuffix(out[0], ".png") ||
		out[1] != "" || !strings.HasSuffix(out[2], ".ico") || out[3] != "" || out[4] != "in/d.pdf" {
		t.Fatalf("%q", out)
	}
	if _, err := importDropped(w, "", []string{good}); !errors.Is(err, ErrNeedSave) {
		t.Fatalf("未命名文档: %v", err)
	}
	if _, err := importDropped(w, doc, []string{good, filepath.Join(dir, "other.png")}); !errors.Is(err, ErrNotDropped) {
		t.Fatalf("未拖入的路径: %v", err)
	}
}

func TestDetectConvert(t *testing.T) {
	cases := map[string]string{
		"II*\x00\x08\x00\x00\x00":          ".tiff",
		"MM\x00*\x00\x00\x00\x08":          ".tiff",
		"\x00\x00\x00\x18ftypheic\x00\x00": ".heic",
		"\x00\x00\x00\x18ftypmif1\x00\x00": ".heic",
		"\x00\x00\x00\x18ftypavif\x00\x00": "", // AVIF 浏览器能显示，不转换
		string(png):                        "",
		"hello":                            "",
	}
	for head, want := range cases {
		if got := detectConvert([]byte(head)); got != want {
			t.Errorf("detectConvert(%q) = %q, want %q", head, got, want)
		}
	}
	for _, n := range []string{"a.png", "B.TIFF", "c.heic", "d.svg"} {
		if !IsImageName(n) {
			t.Errorf("IsImageName(%q) = false", n)
		}
	}
	if IsImageName("a.pdf") || IsImageName("tiff") {
		t.Error("非图片扩展名")
	}
}

// TIFF / HEIC 落盘前转换成 PNG / JPEG；转换失败或结果不对按不是图片处理。
func TestSaveImageConverts(t *testing.T) {
	dir := t.TempDir()
	doc := filepath.Join(dir, "notes.md")
	now := time.Date(2026, 11, 14, 2, 15, 30, 0, time.UTC)
	jpg := []byte{0xFF, 0xD8, 0xFF, 0xE0, 0, 0}
	old := convert
	defer func() { convert = old }()
	var got []string
	convert = func(data []byte, from, to string) ([]byte, error) {
		got = append(got, from+">"+to)
		if to == ".jpg" {
			return jpg, nil
		}
		return png, nil
	}
	if rel, err := SaveDroppedImage(doc, ".tif", []byte("II*\x00rest"), now, Rule{}); err != nil || rel != "assets/image-20261114-021530.png" {
		t.Fatalf("TIFF: %q %v", rel, err)
	}
	if rel, err := SaveImage(doc, []byte("\x00\x00\x00\x18ftypheic\x00\x00"), now, Rule{}); err != nil || rel != "assets/image-20261114-021530.jpg" {
		t.Fatalf("HEIC: %q %v", rel, err)
	}
	if strings.Join(got, ",") != ".tiff>.png,.heic>.jpg" {
		t.Fatalf("转换调用 %q", got)
	}
	convert = func([]byte, string, string) ([]byte, error) { return []byte("garbage"), nil }
	if _, err := SaveImage(doc, []byte("MM\x00*rest"), now, Rule{}); !errors.Is(err, ErrNotImage) {
		t.Fatalf("转换结果不是 PNG: %v", err)
	}
	convert = func([]byte, string, string) ([]byte, error) { return nil, ErrNotImage }
	if _, err := SaveImage(doc, []byte("MM\x00*rest"), now, Rule{}); !errors.Is(err, ErrNotImage) {
		t.Fatalf("不能转换: %v", err)
	}
}

// macOS 上用真实的 sips 转换一张 TIFF。
func TestPlatformConvertTIFF(t *testing.T) {
	if runtime.GOOS != "darwin" {
		t.Skip("只有 macOS 转换 TIFF")
	}
	dir := t.TempDir()
	src := filepath.Join(dir, "a.png")
	one := "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
	b, _ := base64.StdEncoding.DecodeString(one)
	os.WriteFile(src, b, 0o644)
	tiff := filepath.Join(dir, "a.tiff")
	if err := exec.Command("/usr/bin/sips", "-s", "format", "tiff", src, "--out", tiff).Run(); err != nil {
		t.Skip("sips 不可用:", err)
	}
	data, _ := os.ReadFile(tiff)
	rel, err := SaveDroppedImage(filepath.Join(dir, "doc.md"), ".tiff", data, time.Now(), Rule{})
	if err != nil || filepath.Ext(rel) != ".png" {
		t.Fatalf("%q %v", rel, err)
	}
	if out, _ := os.ReadFile(filepath.Join(dir, filepath.FromSlash(rel))); DetectExt(out) != ".png" {
		t.Fatal("转换结果不是 PNG")
	}
}

func TestSafeName(t *testing.T) {
	cases := map[string]string{
		"report.pdf":       "report.pdf",
		"../../etc/passwd": "passwd",
		`C:\x\y.txt`:       "y.txt",
		"a:b*c?.doc":       "a_b_c_.doc",
		"bad\x00name":      "bad_name",
		"..":               "file",
		"":                 "file",
		"trail. ":          "trail",
		"中文 名字.zip":        "中文 名字.zip",
	}
	for in, want := range cases {
		if got := SafeName(in); got != want {
			t.Errorf("SafeName(%q) = %q, want %q", in, got, want)
		}
	}
}

// 粘贴从访达复制的一批文件：图片按图片规则落盘，其他文件原名复制，坏文件跳过，不影响其他文件。
func TestPasteFiles(t *testing.T) {
	dir := t.TempDir()
	doc := filepath.Join(dir, "notes.md")
	now := time.Date(2026, 11, 14, 2, 15, 30, 0, time.UTC)
	write := func(name string, data []byte) string {
		p := filepath.Join(dir, "in", name)
		os.MkdirAll(filepath.Dir(p), 0o755)
		if err := os.WriteFile(p, data, 0o644); err != nil {
			t.Fatal(err)
		}
		return p
	}
	img := write("a.png", png)
	svg := write("b.svg", []byte("<svg xmlns='http://www.w3.org/2000/svg'/>"))
	pdf := write("报告 1.pdf", []byte("%PDF-1.7"))
	pdf2 := filepath.Join(dir, "in2", "报告 1.pdf")
	os.MkdirAll(filepath.Dir(pdf2), 0o755)
	os.WriteFile(pdf2, []byte("%PDF-other"), 0o644)
	bad := write("c.png", []byte("not an image"))
	folder := filepath.Join(dir, "in", "folder")
	os.MkdirAll(folder, 0o755)
	missing := filepath.Join(dir, "in", "gone.txt")
	out, err := pasteFiles(doc, []string{img, svg, pdf, pdf2, bad, folder, missing}, now, Rule{Kind: "assets"})
	if err != nil || len(out) != 7 {
		t.Fatalf("%+v %v", out, err)
	}
	want := []PastedFile{
		{"a.png", "assets/image-20261114-021530.png", true},
		{"b.svg", "assets/image-20261114-021530.svg", true},
		{"报告 1.pdf", "assets/报告 1.pdf", false},
		{"报告 1.pdf", "assets/报告 1-2.pdf", false},
		{"c.png", "", false},
		{"folder", "", false},
		{"gone.txt", "", false},
	}
	for i := range want {
		if out[i] != want[i] {
			t.Errorf("%d: %+v, want %+v", i, out[i], want[i])
		}
	}
	if b, _ := os.ReadFile(filepath.Join(dir, "assets", "报告 1-2.pdf")); string(b) != "%PDF-other" {
		t.Fatal("文件内容不对")
	}
	if out, err := pasteFiles(doc, nil, now, Rule{}); err != nil || out == nil || len(out) != 0 {
		t.Fatalf("剪贴板里没有文件: %+v %v", out, err)
	}
	if _, err := pasteFiles("", []string{pdf}, now, Rule{}); !errors.Is(err, ErrNeedSave) {
		t.Fatalf("未命名文档: %v", err)
	}
}

// 剪贴板里没有文件路径时，页面传来文件内容：按文件名或文件头判断是不是图片。
func TestSavePasted(t *testing.T) {
	dir := t.TempDir()
	doc := filepath.Join(dir, "notes.md")
	now := time.Date(2026, 11, 14, 2, 15, 30, 0, time.UTC)
	cases := []struct {
		name string
		data []byte
		want PastedFile
	}{
		{"image.png", png, PastedFile{"image.png", "assets/image-20261114-021530.png", true}},
		{"logo.svg", []byte("<svg xmlns='http://www.w3.org/2000/svg'/>"), PastedFile{"logo.svg", "assets/image-20261114-021530.svg", true}},
		{"noext", png, PastedFile{"noext", "assets/image-20261114-021530-2.png", true}},
		{"a/b/notes.txt", []byte("hello"), PastedFile{"notes.txt", "assets/notes.txt", false}},
	}
	for _, c := range cases {
		got, err := savePasted(doc, c.name, c.data, now, Rule{})
		if err != nil || got != c.want {
			t.Errorf("savePasted(%q) = %+v %v, want %+v", c.name, got, err, c.want)
		}
	}
	if _, err := savePasted(doc, "x.png", []byte("not an image"), now, Rule{}); !errors.Is(err, ErrNotImage) {
		t.Fatalf("扩展名是图片但内容不是: %v", err)
	}
	if _, err := savePasted("", "x.txt", []byte("hi"), now, Rule{}); !errors.Is(err, ErrNeedSave) {
		t.Fatalf("未命名文档: %v", err)
	}
}

// 从另一个文档复制来的内容里的图片：复制到本文档的图片目录。
func TestImportRefs(t *testing.T) {
	root := t.TempDir()
	src := filepath.Join(root, "src", "a.md")
	os.MkdirAll(filepath.Join(root, "src", "assets"), 0o755)
	os.WriteFile(filepath.Join(root, "src", "assets", "pic one.png"), png, 0o644)
	os.WriteFile(filepath.Join(root, "src", "assets", "fake.png"), []byte("text"), 0o644)
	os.WriteFile(filepath.Join(root, "src", "notes.pdf"), []byte("%PDF"), 0o644)
	doc := filepath.Join(root, "dst", "b.md")
	os.MkdirAll(filepath.Join(root, "dst", "img"), 0o755)
	os.WriteFile(filepath.Join(root, "dst", "img", "own.png"), png, 0o644)
	abs := filepath.Join(root, "src", "assets", "pic one.png")
	refs := []string{
		"assets/pic%20one.png",            // 0 相对来源文档，复制
		"assets/pic one.png",              // 1 同一个文件只复制一次
		filepath.ToSlash(abs),             // 2 绝对路径
		"file://" + filepath.ToSlash(abs), // 3 file URL
		"assets/missing.png",              // 4 找不到
		"assets/fake.png",                 // 5 不是图片
		"notes.pdf",                       // 6 不是图片
		"https://example.com/x.png",       // 7 网络图片
		filepath.ToSlash(filepath.Join(root, "dst", "img", "own.png")), // 8 已在本文档目录内
	}
	if runtime.GOOS == "windows" {
		refs[3] = "file:///" + filepath.ToSlash(abs)
	}
	out, err := importRefs(doc, src, refs, Rule{Kind: "assets"})
	if err != nil {
		t.Fatal(err)
	}
	want := []string{"assets/pic one.png", "assets/pic one.png", "assets/pic one.png", "assets/pic one.png", "", "", "", "", "img/own.png"}
	if strings.Join(out, "|") != strings.Join(want, "|") {
		t.Fatalf("%q\nwant %q", out, want)
	}
	if b, _ := os.ReadFile(filepath.Join(root, "dst", "assets", "pic one.png")); string(b) != string(png) {
		t.Fatal("没有复制到图片目录")
	}
	// 再粘贴一次：同名同内容的文件直接引用，不复制第二份
	if out, _ := importRefs(doc, src, refs[:1], Rule{Kind: "assets"}); out[0] != "assets/pic one.png" {
		t.Fatalf("重复粘贴: %q", out)
	}
	if _, err := os.Stat(filepath.Join(root, "dst", "assets", "pic one-2.png")); err == nil {
		t.Fatal("同内容的图片复制了两份")
	}
	// 不知道来源文档时，相对路径无法解析，原样保留
	if out, _ := importRefs(doc, "", refs[:1], Rule{}); out[0] != "" {
		t.Fatalf("没有来源文档: %q", out)
	}
	// 未命名文档：相对路径改写为绝对路径，绝对路径原样保留
	out, _ = importRefs("", src, []string{refs[0], refs[2]}, Rule{})
	if out[0] != filepath.ToSlash(abs) || out[1] != "" {
		t.Fatalf("未命名文档: %q", out)
	}
}
