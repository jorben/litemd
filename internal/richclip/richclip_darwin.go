//go:build darwin

package richclip

import (
	"fmt"
	"runtime"
	"sync"
	"unsafe"

	"github.com/ebitengine/purego"
	"github.com/ebitengine/purego/objc"
)

const (
	appKitPath = "/System/Library/Frameworks/AppKit.framework/AppKit"
	typeHTML   = "public.html"
	typeText   = "public.utf8-plain-text"
)

var (
	loadOnce sync.Once
	loadErr  error
)

func load() error {
	loadOnce.Do(func() {
		if _, err := purego.Dlopen(appKitPath, purego.RTLD_LAZY|purego.RTLD_GLOBAL); err != nil {
			loadErr = fmt.Errorf("richclip: %w", err)
		}
	})
	return loadErr
}

func sel(name string) objc.SEL { return objc.RegisterName(name) }

func class(name string) objc.ID { return objc.ID(objc.GetClass(name)) }

func withPool(fn func()) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	pool := class("NSAutoreleasePool").Send(sel("alloc")).Send(sel("init"))
	defer pool.Send(sel("drain"))
	fn()
}

func nsString(s string) objc.ID {
	b := append([]byte(s), 0)
	return class("NSString").Send(sel("stringWithUTF8String:"), &b[0])
}

func goString(s objc.ID) string {
	if s == 0 {
		return ""
	}
	p := objc.Send[unsafe.Pointer](s, sel("UTF8String"))
	if p == nil {
		return ""
	}
	n := 0
	for *(*byte)(unsafe.Add(p, n)) != 0 {
		n++
	}
	return string(unsafe.Slice((*byte)(p), n))
}

func nsData(b []byte) objc.ID {
	if len(b) == 0 {
		return class("NSData").Send(sel("data"))
	}
	return class("NSData").Send(sel("dataWithBytes:length:"), unsafe.Pointer(&b[0]), uint(len(b)))
}

func count(arr objc.ID) int {
	if arr == 0 {
		return 0
	}
	return int(objc.Send[uint](arr, sel("count")))
}

func at(arr objc.ID, i int) objc.ID { return arr.Send(sel("objectAtIndex:"), uint(i)) }

func replace(html, text string) (bool, error) {
	if err := load(); err != nil {
		return false, err
	}
	var ok bool
	var err error
	withPool(func() {
		ok, err = replaceIn(class("NSPasteboard").Send(sel("generalPasteboard")), html, text)
	})
	return ok, err
}

// replaceIn 在 board 上做替换（测试用独立的剪贴板）。须在自动释放池里调用。
//
// WebKit 复制时只写一个剪贴板项；不是一项、没有 HTML 或纯文本对不上，都说明剪贴板已经不是这次复制的内容。
// 新的剪贴板项按原来的顺序带上所有表示，只把 public.html 换掉。
func replaceIn(board objc.ID, html, text string) (bool, error) {
	items := board.Send(sel("pasteboardItems"))
	if count(items) != 1 {
		return false, nil
	}
	item := at(items, 0)
	if !sameText(goString(item.Send(sel("stringForType:"), nsString(typeText))), text) {
		return false, nil
	}
	types := item.Send(sel("types"))
	next := class("NSPasteboardItem").Send(sel("alloc")).Send(sel("init")).Send(sel("autorelease"))
	htmlData := nsData([]byte(html))
	hasHTML := false
	for i := range count(types) {
		t := at(types, i)
		data := htmlData
		if goString(t) == typeHTML {
			hasHTML = true
		} else if data = item.Send(sel("dataForType:"), t); data == 0 {
			continue
		}
		if !objc.Send[bool](next, sel("setData:forType:"), data, t) {
			return false, fmt.Errorf("richclip: cannot set %s", goString(t))
		}
	}
	if !hasHTML {
		return false, nil
	}
	board.Send(sel("clearContents"))
	arr := class("NSArray").Send(sel("arrayWithObject:"), next)
	if !objc.Send[bool](board, sel("writeObjects:"), arr) {
		return false, fmt.Errorf("richclip: cannot write pasteboard")
	}
	return true, nil
}
