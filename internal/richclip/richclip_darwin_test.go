//go:build darwin

package richclip

import (
	"testing"

	"github.com/ebitengine/purego/objc"
)

// 用独立的剪贴板（pasteboardWithUniqueName），不碰系统剪贴板。
func withBoard(t *testing.T, fn func(board objc.ID)) {
	t.Helper()
	if err := load(); err != nil {
		t.Skip(err)
	}
	withPool(func() {
		board := class("NSPasteboard").Send(sel("pasteboardWithUniqueName"))
		defer board.Send(sel("releaseGlobally"))
		fn(board)
	})
}

// 模拟 WebKit 复制后的剪贴板：一项，含 HTML、纯文本与 WebKit 的同源数据。
func writeWebKitCopy(board objc.ID, html, text string, custom []byte) {
	board.Send(sel("clearContents"))
	item := class("NSPasteboardItem").Send(sel("alloc")).Send(sel("init")).Send(sel("autorelease"))
	item.Send(sel("setData:forType:"), nsData([]byte(html)), nsString(typeHTML))
	item.Send(sel("setData:forType:"), nsData([]byte(text)), nsString(typeText))
	item.Send(sel("setData:forType:"), nsData(custom), nsString("com.apple.WebKit.custom-pasteboard-data"))
	board.Send(sel("writeObjects:"), class("NSArray").Send(sel("arrayWithObject:"), item))
}

func dataString(item objc.ID, typ string) string {
	return goString(class("NSString").Send(sel("alloc")).Send(sel("initWithData:encoding:"), item.Send(sel("dataForType:"), nsString(typ)), uint(4)).Send(sel("autorelease")))
}

func types(item objc.ID) []string {
	arr := item.Send(sel("types"))
	var out []string
	for i := range count(arr) {
		out = append(out, goString(at(arr, i)))
	}
	return out
}

func TestReplaceKeepsOtherRepresentations(t *testing.T) {
	withBoard(t, func(board objc.ID) {
		writeWebKitCopy(board, `<p style="font-size: medium">正文</p>`, "正文\n", []byte("origin+原始 HTML"))
		ok, err := replaceIn(board, `<p class="MsoNormal">正文</p>`, "正文")
		if err != nil || !ok {
			t.Fatalf("replaceIn = %v, %v", ok, err)
		}
		items := board.Send(sel("pasteboardItems"))
		if count(items) != 1 {
			t.Fatalf("items = %d", count(items))
		}
		item := at(items, 0)
		if got := types(item); len(got) != 3 || got[0] != typeHTML || got[1] != typeText || got[2] != "com.apple.WebKit.custom-pasteboard-data" {
			t.Fatalf("types = %v", got)
		}
		if got := dataString(item, typeHTML); got != `<p class="MsoNormal">正文</p>` {
			t.Fatalf("html = %q", got)
		}
		if got := dataString(item, typeText); got != "正文\n" {
			t.Fatalf("text = %q", got)
		}
		if got := dataString(item, "com.apple.WebKit.custom-pasteboard-data"); got != "origin+原始 HTML" {
			t.Fatalf("custom = %q", got)
		}
	})
}

func TestReplaceSkipsWhenClipboardChanged(t *testing.T) {
	withBoard(t, func(board objc.ID) {
		writeWebKitCopy(board, "<p>别处复制的</p>", "别处复制的", nil)
		ok, err := replaceIn(board, "<p>这次</p>", "这次")
		if err != nil || ok {
			t.Fatalf("replaceIn = %v, %v", ok, err)
		}
		if got := dataString(at(board.Send(sel("pasteboardItems")), 0), typeHTML); got != "<p>别处复制的</p>" {
			t.Fatalf("html = %q", got)
		}
	})
}

func TestReplaceSkipsWithoutHTML(t *testing.T) {
	withBoard(t, func(board objc.ID) {
		board.Send(sel("clearContents"))
		board.Send(sel("setString:forType:"), nsString("只有文本"), nsString(typeText))
		ok, err := replaceIn(board, "<p>只有文本</p>", "只有文本")
		if err != nil || ok {
			t.Fatalf("replaceIn = %v, %v", ok, err)
		}
	})
}
