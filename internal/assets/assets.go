// Package assets 提供文档引用的本地图片（lmasset 协议）、图片与文件的粘贴/拖入落盘和单张网络图片加载
// （PRD F6，技术方案 3.5 节与第 7 节）。
//
// 安全约束（NF5）：
//   - 协议按窗口令牌限定作用域，并核对请求来自令牌所属窗口；
//   - 只提供图片类文件（扩展名与文件头双重判断），允许 ../ 等文档目录之外的路径；
//   - 写盘只发生在文档目录下的图片目录；拖入的路径必须是本窗口最近一次拖放登记过的；
//   - 粘贴的文件路径只从系统剪贴板读取，页面不能指定；粘贴内容里引用的本地文件只复制图片
//     （与 lmasset 协议能提供的范围相同）；
//   - 网络图片只接受 http(s)，拒绝回环、内网、链路本地地址，只返回图片，上限 20 MB。
package assets

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/egoist/mygo"

	"github.com/jorben/litemd/internal/localpath"
	"github.com/jorben/litemd/internal/session"
)

// Scheme 是本地图片协议名。
const Scheme = "lmasset"

// 大小上限。
const (
	MaxPaste = 50 << 20
	MaxFetch = 20 << 20
)

var imageExt = map[string]string{
	".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif",
	".webp": "image/webp", ".avif": "image/avif", ".bmp": "image/bmp", ".ico": "image/x-icon", ".svg": "image/svg+xml",
}

// convertExt 是 WebView 和常见 Markdown 渲染器显示不了、落盘时转换的图片格式 → 转换后的扩展名。
// TIFF 无损转 PNG；HEIC / HEIF 是照片，转 JPEG。
var convertExt = map[string]string{".tif": ".png", ".tiff": ".png", ".heic": ".jpg", ".heif": ".jpg"}

// 错误。
var (
	ErrNotImage    = errors.New("assets: 不是图片")
	ErrNeedSave    = errors.New("assets: 未命名文档请先保存再粘贴图片") // F6.4
	ErrTooLarge    = errors.New("assets: 文件太大")
	ErrNotDropped  = errors.New("assets: 路径不是本窗口拖入的")
	ErrBadURL      = errors.New("assets: 只能加载 http(s) 图片")
	ErrPrivateAddr = errors.New("assets: 不能加载本机或内网地址的图片")
	ErrBadCustom   = errors.New("assets: 自定义目录必须在文档目录之内")
)

// Base 返回某个令牌的协议 URL 前缀（Windows 上 WebView2 把自定义协议映射到 http://<scheme>.localhost）。
func Base(token string) string {
	if runtime.GOOS == "windows" {
		return "http://" + Scheme + ".localhost/" + token + "/"
	}
	return Scheme + "://localhost/" + token + "/"
}

// Sniff 按文件头判断是不是图片，返回 MIME 类型。ext 用于 SVG（文本格式，没有魔数）。
func Sniff(head []byte, ext string) (string, bool) {
	want, ok := imageExt[strings.ToLower(ext)]
	if !ok {
		return "", false
	}
	if want == "image/svg+xml" {
		h := strings.ToLower(string(bytes.TrimLeft(head, "\ufeff \t\r\n")))
		return want, strings.HasPrefix(h, "<svg") || strings.HasPrefix(h, "<?xml") || strings.HasPrefix(h, "<!--")
	}
	switch {
	case bytes.HasPrefix(head, []byte("\x89PNG\r\n\x1a\n")),
		bytes.HasPrefix(head, []byte{0xFF, 0xD8, 0xFF}),
		bytes.HasPrefix(head, []byte("GIF87a")), bytes.HasPrefix(head, []byte("GIF89a")),
		len(head) >= 12 && string(head[0:4]) == "RIFF" && string(head[8:12]) == "WEBP",
		len(head) >= 12 && string(head[4:8]) == "ftyp" && (string(head[8:12]) == "avif" || string(head[8:12]) == "avis"),
		bytes.HasPrefix(head, []byte("BM")),
		bytes.HasPrefix(head, []byte{0, 0, 1, 0}):
		return want, true
	}
	return "", false
}

// DetectExt 按文件头返回位图的扩展名（粘贴的图片没有文件名）；不是位图时返回空字符串。
func DetectExt(head []byte) string {
	switch {
	case bytes.HasPrefix(head, []byte("\x89PNG\r\n\x1a\n")):
		return ".png"
	case bytes.HasPrefix(head, []byte{0xFF, 0xD8, 0xFF}):
		return ".jpg"
	case bytes.HasPrefix(head, []byte("GIF87a")), bytes.HasPrefix(head, []byte("GIF89a")):
		return ".gif"
	case len(head) >= 12 && string(head[0:4]) == "RIFF" && string(head[8:12]) == "WEBP":
		return ".webp"
	case len(head) >= 12 && string(head[4:8]) == "ftyp" && (string(head[8:12]) == "avif" || string(head[8:12]) == "avis"):
		return ".avif"
	case bytes.HasPrefix(head, []byte("BM")):
		return ".bmp"
	}
	return ""
}

// detectConvert 按文件头识别需要转换的图片（TIFF、HEIC / HEIF），返回它在 convertExt 里的扩展名；
// 不是时返回空字符串。
func detectConvert(head []byte) string {
	switch {
	case bytes.HasPrefix(head, []byte("II*\x00")), bytes.HasPrefix(head, []byte("MM\x00*")):
		return ".tiff"
	case len(head) >= 12 && string(head[4:8]) == "ftyp":
		switch string(head[8:12]) {
		case "heic", "heix", "heim", "heis", "hevc", "hevx", "hevm", "hevs", "mif1", "msf1":
			return ".heic"
		}
	}
	return ""
}

// convert 把 TIFF / HEIC 转成 PNG / JPEG（平台实现：macOS 用系统自带的 sips，其他平台不支持，
// 返回 ErrNotImage）。测试中可替换。
var convert = platformConvert

// IsImageName 报告文件名是不是按图片处理的扩展名（含落盘时转换的格式）。
func IsImageName(name string) bool {
	ext := strings.ToLower(filepath.Ext(name))
	_, ok := imageExt[ext]
	_, conv := convertExt[ext]
	return ok || conv
}

// Resolve 把 Markdown 中的图片引用解析为绝对路径：相对路径按文档目录，支持 file:// 与绝对路径。
// 返回空字符串表示不是本地文件（如 http），或是文档所在共享之外的 Windows UNC 路径：打开它会连接
// 远程主机并发送 NTLM 凭据，关闭加载网络图片也拦不住，所以不访问文件系统直接拒绝。
func Resolve(dir, ref string) string {
	if ref == "" {
		return ""
	}
	if u, err := url.Parse(ref); err == nil && u.Scheme != "" && len(u.Scheme) > 1 {
		if u.Scheme != "file" {
			return ""
		}
		ref = localpath.FromFileURL(u)
	} else if dec, err := url.PathUnescape(ref); err == nil {
		ref = dec
	}
	if i := strings.IndexAny(ref, "?#"); i >= 0 {
		ref = ref[:i]
	}
	p := localpath.Join(dir, filepath.FromSlash(ref))
	if localpath.ForeignUNC(dir, p) {
		return ""
	}
	return p
}

// Register 注册 lmasset 协议，须在创建窗口之前调用。
func Register() {
	session.AssetBase = Base
	mygo.Protocol.HandleFunc(Scheme, serve)
}

func serve(w http.ResponseWriter, r *http.Request) {
	parts := strings.SplitN(strings.TrimPrefix(r.URL.EscapedPath(), "/"), "/", 2)
	if len(parts) != 2 {
		http.NotFound(w, r)
		return
	}
	d, win := session.DocForToken(parts[0])
	if d == nil || mygo.CallerWindow(r.Context()) != win {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	ref, err := url.PathUnescape(parts[1])
	if err != nil {
		http.NotFound(w, r)
		return
	}
	dir := ""
	if p := d.State().Path; p != "" {
		dir = filepath.Dir(p)
	}
	p := Resolve(dir, ref)
	if p == "" {
		http.NotFound(w, r)
		return
	}
	f, err := os.Open(p)
	if err != nil {
		http.NotFound(w, r) // F6.7：页面显示占位和原始路径
		return
	}
	defer f.Close()
	fi, err := f.Stat()
	if err != nil || !fi.Mode().IsRegular() {
		http.NotFound(w, r)
		return
	}
	head := make([]byte, 512)
	n, _ := io.ReadFull(f, head)
	mime, ok := Sniff(head[:n], filepath.Ext(p))
	if !ok {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", mime)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	if mime == "image/svg+xml" {
		w.Header().Set("Content-Security-Policy", "script-src 'none'")
	}
	http.ServeContent(w, r, "", fi.ModTime(), f)
}

// ---- 拖入路径登记 ----

type dropSet struct {
	paths map[string]bool
	at    time.Time
}

var (
	dropMu sync.Mutex
	drops  = map[any]*dropSet{}
	now    = time.Now
)

// DropTTL 是拖放登记的有效期。
const DropTTL = 10 * time.Second

// TrackDrops 记录窗口每次拖放的路径，供 importDropped 校验（第 7 节）。
func TrackDrops(w *mygo.Window) {
	w.OnFileDrop(func(e *mygo.FileDropEvent) { recordDrop(w, e.Paths) })
	w.OnClosed(func() { dropMu.Lock(); delete(drops, w); dropMu.Unlock() })
}

func recordDrop(w any, paths []string) {
	set := &dropSet{paths: map[string]bool{}, at: now()}
	for _, p := range paths {
		set.paths[filepath.Clean(p)] = true
	}
	dropMu.Lock()
	drops[w] = set
	dropMu.Unlock()
}

func wasDropped(w any, p string) bool {
	dropMu.Lock()
	defer dropMu.Unlock()
	s := drops[w]
	return s != nil && now().Sub(s.at) < DropTTL && s.paths[filepath.Clean(p)]
}

// ---- 图片落盘 ----

// Rule 是图片保存位置规则（F6.3，设置中可改；默认 ./assets/，D4）。
type Rule struct {
	Kind   string `json:"kind"`   // assets / named / same / custom
	Custom string `json:"custom"` // custom 时的相对路径
}

// CurrentRule 由设置包注入。
var CurrentRule = func() Rule { return Rule{Kind: "assets"} }

// TargetDir 返回图片目录（绝对路径）和它相对文档目录的写法。
func TargetDir(docPath string, r Rule) (abs, rel string, err error) {
	dir := filepath.Dir(docPath)
	switch r.Kind {
	case "named":
		rel = strings.TrimSuffix(filepath.Base(docPath), filepath.Ext(docPath)) + ".assets"
	case "same":
		rel = ""
	case "custom":
		if !localpath.RelDirInside(r.Custom) {
			return "", "", ErrBadCustom
		}
		// \ 与 / 都是分隔符（与设置页的校验一致），插入 Markdown 的路径统一用 /
		rel = filepath.Clean(filepath.FromSlash(strings.ReplaceAll(r.Custom, `\`, "/")))
		if rel == "." {
			rel = ""
		}
	default:
		rel = "assets"
	}
	return filepath.Join(dir, rel), filepath.ToSlash(rel), nil
}

// UniqueName 在 dir 中为 base 找一个不冲突的文件名：image-20261114-021530.png、…-2.png。
func UniqueName(dir, base string) string {
	ext := filepath.Ext(base)
	stem := strings.TrimSuffix(base, ext)
	name := base
	for i := 2; ; i++ {
		if _, err := os.Lstat(filepath.Join(dir, name)); os.IsNotExist(err) {
			return name
		}
		name = fmt.Sprintf("%s-%d%s", stem, i, ext)
	}
}

// SaveImage 把图片字节写到文档的图片目录，返回插入 Markdown 用的相对路径。
func SaveImage(docPath string, data []byte, now time.Time, r Rule) (string, error) {
	return saveImage(docPath, "", data, now, r)
}

// SaveDroppedImage 同 SaveImage，用于拖入的图片文件，srcExt 是原文件的扩展名。位图按文件头定扩展名；
// SVG 和 ICO 没有 DetectExt 认得的文件头，用 Sniff 按原扩展名核对内容后沿用原扩展名。
func SaveDroppedImage(docPath, srcExt string, data []byte, now time.Time, r Rule) (string, error) {
	return saveImage(docPath, srcExt, data, now, r)
}

func saveImage(docPath, srcExt string, data []byte, now time.Time, r Rule) (string, error) {
	if docPath == "" {
		return "", ErrNeedSave
	}
	if len(data) > MaxPaste {
		return "", ErrTooLarge
	}
	head := data
	if len(head) > 512 {
		head = head[:512]
	}
	ext := DetectExt(head)
	if e := strings.ToLower(srcExt); ext == "" && (e == ".svg" || e == ".ico") {
		if _, ok := Sniff(head, e); ok {
			ext = e
		}
	}
	if from := detectConvert(head); ext == "" && from != "" {
		out, err := convert(data, from, convertExt[from])
		if err != nil {
			return "", err
		}
		if len(out) > MaxPaste {
			return "", ErrTooLarge
		}
		if DetectExt(out[:min(len(out), 512)]) != convertExt[from] {
			return "", ErrNotImage
		}
		data, ext = out, convertExt[from]
	}
	if ext == "" {
		return "", ErrNotImage
	}
	abs, rel, err := TargetDir(docPath, r)
	if err != nil {
		return "", err
	}
	if err := os.MkdirAll(abs, 0o755); err != nil {
		return "", err
	}
	name := UniqueName(abs, "image-"+now.Format("20060102-150405")+ext)
	f, err := os.OpenFile(filepath.Join(abs, name), os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
	if err != nil {
		return "", err
	}
	if _, err := f.Write(data); err != nil {
		f.Close()
		return "", err
	}
	if err := f.Close(); err != nil {
		return "", err
	}
	return joinRel(rel, name), nil
}

func joinRel(rel, name string) string {
	if rel == "" {
		return name
	}
	return rel + "/" + name
}

// SafeName 把来自剪贴板或页面的文件名整理成能落盘的名字：只取最后一段，去掉控制字符和
// Windows 不允许的字符；整理后为空时用 file。
func SafeName(name string) string {
	if i := strings.LastIndexAny(name, `/\`); i >= 0 {
		name = name[i+1:]
	}
	name = strings.Map(func(r rune) rune {
		if r < 0x20 || r == 0x7f || strings.ContainsRune(`<>:"|?*`, r) {
			return '_'
		}
		return r
	}, name)
	name = strings.TrimRight(strings.TrimSpace(name), ". ")
	if name == "" || name == "." || name == ".." {
		return "file"
	}
	return name
}

// writeInto 在文档的图片目录里新建一个不重名的文件（沿用 name，重名时加序号）并写入内容，
// 返回插入 Markdown 用的相对路径。写入失败时删掉写了一半的文件。
// reuse 为真且目录里已有同名、内容与 same 相同的文件时，直接返回它，不再复制一份。
func writeInto(docPath, name string, r Rule, same []byte, reuse bool, write func(io.Writer) error) (string, error) {
	if docPath == "" {
		return "", ErrNeedSave
	}
	abs, rel, err := TargetDir(docPath, r)
	if err != nil {
		return "", err
	}
	if err := os.MkdirAll(abs, 0o755); err != nil {
		return "", err
	}
	name = SafeName(name)
	if reuse {
		if b, err := os.ReadFile(filepath.Join(abs, name)); err == nil && bytes.Equal(b, same) {
			return joinRel(rel, name), nil
		}
	}
	for {
		n := UniqueName(abs, name)
		target := filepath.Join(abs, n)
		f, err := os.OpenFile(target, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
		if os.IsExist(err) {
			continue // 与另一次写入撞名：换下一个序号
		}
		if err != nil {
			return "", err
		}
		werr := write(f)
		if cerr := f.Close(); werr == nil {
			werr = cerr
		}
		if werr != nil {
			os.Remove(target)
			return "", werr
		}
		return joinRel(rel, n), nil
	}
}

// SaveFile 把粘贴的非图片文件写到文档的图片目录（与图片同一目录），沿用原文件名，重名时加序号。
func SaveFile(docPath, name string, data []byte, r Rule) (string, error) {
	if len(data) > MaxPaste {
		return "", ErrTooLarge
	}
	return writeInto(docPath, name, r, nil, false, func(w io.Writer) error {
		_, err := w.Write(data)
		return err
	})
}

// RelTo 返回 target 相对文档目录的写法（拖入非图片文件时插入链接，F6.5）。
func RelTo(docPath, target string) (string, error) {
	r, err := filepath.Rel(filepath.Dir(docPath), target)
	if err != nil {
		return "", err
	}
	return filepath.ToSlash(r), nil
}

// ---- 网络图片 ----

// IsPrivate 报告地址是否为回环、内网、链路本地或未指定地址。
func IsPrivate(ip net.IP) bool {
	return ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() ||
		ip.IsUnspecified() || ip.IsMulticast() || ip.IsInterfaceLocalMulticast()
}

// fetchClient 在建立连接时检查实际连接的地址，防止 DNS 重绑定绕过（第 7 节）。
var fetchClient = &http.Client{
	Timeout: 30 * time.Second,
	Transport: &http.Transport{
		Proxy: http.ProxyFromEnvironment,
		DialContext: (&net.Dialer{Timeout: 10 * time.Second, Control: func(_, address string, _ syscall.RawConn) error {
			host, _, err := net.SplitHostPort(address)
			if err != nil {
				return err
			}
			if ip := net.ParseIP(host); ip == nil || IsPrivate(ip) {
				return ErrPrivateAddr
			}
			return nil
		}}).DialContext,
	},
	CheckRedirect: func(req *http.Request, via []*http.Request) error {
		if len(via) >= 5 {
			return errors.New("assets: 重定向太多")
		}
		if req.URL.Scheme != "http" && req.URL.Scheme != "https" {
			return ErrBadURL
		}
		return nil
	},
}

// Fetch 下载单张网络图片（F6.2：关闭加载网络图片后，用户点击单张时）。
func Fetch(ctx context.Context, raw string) ([]byte, string, error) {
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return nil, "", ErrBadURL
	}
	if ip := net.ParseIP(u.Hostname()); ip != nil && IsPrivate(ip) {
		return nil, "", ErrPrivateAddr
	}
	if h := strings.ToLower(u.Hostname()); h == "localhost" || strings.HasSuffix(h, ".localhost") {
		return nil, "", ErrPrivateAddr
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, raw, nil)
	if err != nil {
		return nil, "", err
	}
	resp, err := fetchClient.Do(req)
	if err != nil {
		return nil, "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, "", fmt.Errorf("assets: HTTP %d", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, MaxFetch+1))
	if err != nil {
		return nil, "", err
	}
	if len(data) > MaxFetch {
		return nil, "", ErrTooLarge
	}
	ext := filepath.Ext(u.Path)
	ct := strings.ToLower(strings.TrimSpace(strings.Split(resp.Header.Get("Content-Type"), ";")[0]))
	if ct == "image/svg+xml" {
		ext = ".svg"
	}
	head := data
	if len(head) > 512 {
		head = head[:512]
	}
	for _, e := range []string{ext, ".png", ".jpg", ".gif", ".webp", ".avif", ".bmp", ".ico"} {
		if mime, ok := Sniff(head, e); ok {
			return data, mime, nil
		}
	}
	return nil, "", ErrNotImage
}

// ---- 绑定服务 ----

// Service 是绑定给文档页面的 Assets 服务。
type Service struct{}

// Image 是 fetchImage 的结果（[]byte 在 TS 中为 base64 字符串）。
type Image struct {
	Data []byte `json:"data"`
	Mime string `json:"mime"`
}

func docPath(ctx context.Context) (*mygo.Window, string, error) {
	w := mygo.CallerWindow(ctx)
	d := session.ForWindow(w)
	if d == nil {
		return nil, "", session.ErrNoDocument
	}
	return w, d.State().Path, nil
}

// SaveImage：粘贴的图片落盘，返回相对路径（F6.3/F6.4）。
func (Service) SaveImage(ctx context.Context, data []byte) (string, error) {
	_, p, err := docPath(ctx)
	if err != nil {
		return "", err
	}
	return SaveImage(p, data, time.Now(), CurrentRule())
}

// ImportDropped：拖入正文的文件。图片复制到图片目录，其他文件只计算相对路径（F6.3/F6.5）。
// 结果与 paths 一一对应；某张图片读不了、不是图片或太大时，它的结果为空字符串（页面跳过），不影响其他文件。
func (Service) ImportDropped(ctx context.Context, paths []string) ([]string, error) {
	w, p, err := docPath(ctx)
	if err != nil {
		return nil, err
	}
	return importDropped(w, p, paths)
}

// importDropped 是 ImportDropped 的实现：w 是调用者窗口（核对拖放登记），p 是文档路径（未命名为空）。
func importDropped(w any, p string, paths []string) ([]string, error) {
	out := make([]string, 0, len(paths))
	for _, src := range paths {
		if !wasDropped(w, src) {
			return nil, ErrNotDropped
		}
		if IsImageName(src) {
			if p == "" {
				return nil, ErrNeedSave
			}
			data, err := os.ReadFile(src)
			if err != nil {
				out = append(out, "")
				continue
			}
			rel, err := SaveDroppedImage(p, filepath.Ext(src), data, time.Now(), CurrentRule())
			if errors.Is(err, ErrNotImage) || errors.Is(err, ErrTooLarge) {
				out = append(out, "")
				continue
			}
			if err != nil {
				return nil, err
			}
			out = append(out, rel)
			continue
		}
		if p == "" {
			out = append(out, filepath.ToSlash(src))
			continue
		}
		rel, err := RelTo(p, src)
		if err != nil {
			return nil, err
		}
		out = append(out, rel)
	}
	return out, nil
}

// PastedFile 是粘贴的一个文件的落盘结果。
type PastedFile struct {
	Name  string `json:"name"`  // 原文件名，插入链接时作链接文字
	Ref   string `json:"ref"`   // 插入 Markdown 的相对路径；空字符串表示没有插入（读不了、是文件夹、太大或图片格式不支持）
	Image bool   `json:"image"` // 作为图片插入（否则插入链接）
}

// clipboardFiles 读系统剪贴板里复制的文件路径（访达 / 资源管理器里拷贝的文件）；没有时返回空。测试中可替换。
var clipboardFiles = func() []string {
	paths, err := mygo.Clipboard.ReadFiles()
	if err != nil {
		return nil
	}
	return paths
}

// PasteFiles：粘贴从访达 / 资源管理器复制的文件（F6.3）。WebView 只把第一个文件交给页面，也不给路径，
// 所以从系统剪贴板读取全部文件路径；剪贴板里没有文件路径（截图、网页里复制的图片）时返回空列表，页面改用
// SaveFile。图片按图片规则落盘（TIFF、HEIC 转成 PNG、JPEG），其他文件以原名复制到同一目录。
// 结果与剪贴板里的文件一一对应；某个文件读不了、是文件夹或不是能用的图片时，它的 Ref 为空，不影响其他文件。
func (Service) PasteFiles(ctx context.Context) ([]PastedFile, error) {
	_, p, err := docPath(ctx)
	if err != nil {
		return nil, err
	}
	return pasteFiles(p, clipboardFiles(), time.Now(), CurrentRule())
}

func pasteFiles(p string, paths []string, now time.Time, r Rule) ([]PastedFile, error) {
	out := make([]PastedFile, 0, len(paths))
	if len(paths) > 0 && p == "" {
		return nil, ErrNeedSave
	}
	for _, src := range paths {
		pf := PastedFile{Name: filepath.Base(src)}
		fi, err := os.Stat(src)
		if err != nil || !fi.Mode().IsRegular() {
			out = append(out, pf) // 读不了或是文件夹：跳过
			continue
		}
		if IsImageName(src) {
			if fi.Size() > MaxPaste {
				out = append(out, pf)
				continue
			}
			data, err := os.ReadFile(src)
			if err != nil {
				out = append(out, pf)
				continue
			}
			rel, err := SaveDroppedImage(p, filepath.Ext(src), data, now, r)
			if errors.Is(err, ErrNotImage) || errors.Is(err, ErrTooLarge) {
				out = append(out, pf)
				continue
			}
			if err != nil {
				return nil, err
			}
			pf.Ref, pf.Image = rel, true
			out = append(out, pf)
			continue
		}
		f, err := os.Open(src)
		if err != nil {
			out = append(out, pf)
			continue
		}
		rel, err := writeInto(p, pf.Name, r, nil, false, func(w io.Writer) error {
			_, err := io.Copy(w, f)
			return err
		})
		f.Close()
		if err != nil {
			return nil, err
		}
		pf.Ref = rel
		out = append(out, pf)
	}
	return out, nil
}

// SaveFile：粘贴的单个文件内容（剪贴板里没有文件路径时，页面把 WebView 给的文件内容传过来）。
// 是图片（按文件名或文件头判断）就按图片规则落盘，否则以原名写到同一目录。
func (Service) SaveFile(ctx context.Context, name string, data []byte) (PastedFile, error) {
	_, p, err := docPath(ctx)
	if err != nil {
		return PastedFile{}, err
	}
	return savePasted(p, name, data, time.Now(), CurrentRule())
}

func savePasted(p, name string, data []byte, now time.Time, r Rule) (PastedFile, error) {
	pf := PastedFile{Name: SafeName(name)}
	head := data[:min(len(data), 512)]
	if IsImageName(name) || DetectExt(head) != "" || detectConvert(head) != "" {
		rel, err := SaveDroppedImage(p, filepath.Ext(name), data, now, r)
		if err != nil {
			return pf, err
		}
		pf.Ref, pf.Image = rel, true
		return pf, nil
	}
	rel, err := SaveFile(p, name, data, r)
	if err != nil {
		return pf, err
	}
	pf.Ref = rel
	return pf, nil
}

// ImportRefs：粘贴的内容里引用的本地图片（F6.3）。从另一个文档复制来的相对路径按来源文档 srcDoc 解析，
// 绝对路径、file:// 与 lmasset 地址直接解析；是图片就复制到本文档的图片目录（目录里已有同名同内容的
// 文件时直接引用），已在本文档目录之内的改写为相对路径。结果与 refs 一一对应，空字符串表示原样保留
// （找不到、不是图片或太大）。未命名文档没有图片目录：从其他文档带来的相对路径改写为绝对路径，保证能显示。
func (Service) ImportRefs(ctx context.Context, srcDoc string, refs []string) ([]string, error) {
	_, p, err := docPath(ctx)
	if err != nil {
		return nil, err
	}
	return importRefs(p, srcDoc, refs, CurrentRule())
}

// lmassetPrefixes 是 lmasset 地址的两种写法（Windows 上 WebView2 映射到 http://lmasset.localhost）。
var lmassetPrefixes = []string{Scheme + "://localhost/", "http://" + Scheme + ".localhost/"}

// resolveRef 把粘贴内容里的引用解析为本机路径；不是本地文件时返回空字符串。relative 报告引用是不是相对路径。
func resolveRef(srcDir, ref string) (p string, relative bool) {
	for _, prefix := range lmassetPrefixes {
		if rest, ok := strings.CutPrefix(ref, prefix); ok {
			token, inner, _ := strings.Cut(rest, "/")
			d, _ := session.DocForToken(token)
			if d == nil {
				return "", false
			}
			inner, err := url.PathUnescape(inner)
			if err != nil {
				return "", false
			}
			dir := ""
			if dp := d.State().Path; dp != "" {
				dir = filepath.Dir(dp)
			}
			p = Resolve(dir, inner)
			return p, false
		}
	}
	// 不靠目录就解析不出来的是相对路径
	return Resolve(srcDir, ref), Resolve("", ref) == ""
}

func importRefs(p, srcDoc string, refs []string, r Rule) ([]string, error) {
	srcDir := ""
	if srcDoc != "" {
		srcDir = filepath.Dir(srcDoc)
	}
	out := make([]string, len(refs))
	type key struct {
		abs      string
		relative bool
	}
	done := map[key]string{} // 同一个文件只复制一次
	for i, ref := range refs {
		abs, relative := resolveRef(srcDir, ref) // Resolve 只返回绝对路径或空字符串
		if abs == "" {
			continue
		}
		k := key{abs, relative}
		if v, ok := done[k]; ok {
			out[i] = v
			continue
		}
		v, err := importRef(p, abs, relative, r)
		if err != nil {
			return nil, err
		}
		done[k], out[i] = v, v
	}
	return out, nil
}

// importRef 处理一个解析好的本地图片：见 ImportRefs。只有写图片目录失败时返回错误。
func importRef(p, abs string, relative bool, r Rule) (string, error) {
	fi, err := os.Stat(abs)
	if err != nil || !fi.Mode().IsRegular() || fi.Size() > MaxPaste {
		return "", nil
	}
	if p == "" {
		if relative {
			return filepath.ToSlash(abs), nil
		}
		return "", nil
	}
	if rel, err := filepath.Rel(filepath.Dir(p), abs); err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return filepath.ToSlash(rel), nil
	}
	data, err := os.ReadFile(abs)
	if err != nil {
		return "", nil
	}
	if _, ok := Sniff(data[:min(len(data), 512)], filepath.Ext(abs)); !ok {
		return "", nil
	}
	return writeInto(p, filepath.Base(abs), r, data, true, func(w io.Writer) error {
		_, err := w.Write(data)
		return err
	})
}

// FetchImage：单张网络图片。
func (Service) FetchImage(ctx context.Context, rawURL string) (Image, error) {
	if _, _, err := docPath(ctx); err != nil {
		return Image{}, err
	}
	data, mime, err := Fetch(ctx, rawURL)
	return Image{Data: data, Mime: mime}, err
}
