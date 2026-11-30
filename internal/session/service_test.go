package session

import "testing"

// 副本在创建窗口时已是「已编辑」，newDocWindow 靠 Duplicating 把它与从恢复副本重建的文档区分开（D10）：
// mygo 在 Duplicate 里同步创建副本的窗口，登记要覆盖这次调用，调用结束后撤销。
func TestDuplicatingCoversWindowCreation(t *testing.T) {
	old := duplicateDoc
	defer func() { duplicateDoc = old }()
	during := false
	duplicateDoc = func(*Document) { during = Duplicating() }
	if Duplicating() {
		t.Fatal("没有在建副本")
	}
	Duplicate(nil)
	if !during {
		t.Fatal("创建副本窗口时应能看到登记")
	}
	if Duplicating() {
		t.Fatal("副本建好后应撤销登记，否则之后从恢复副本重建的文档不再提示")
	}
}
