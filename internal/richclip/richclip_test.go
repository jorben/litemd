package richclip

import "testing"

func TestSameText(t *testing.T) {
	cases := []struct {
		a, b string
		want bool
	}{
		{"正文", "正文", true},
		{"一\r\n二\n", "一\n二", true},
		{"a\u00a0b", "a b", true},
		{"正文", "别的", false},
		{"", "", true},
	}
	for _, c := range cases {
		if got := sameText(c.a, c.b); got != c.want {
			t.Errorf("sameText(%q, %q) = %v", c.a, c.b, got)
		}
	}
}
