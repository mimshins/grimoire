package collections

import (
	"fmt"
	"strings"
	"testing"
	"unicode/utf8"
)

func Example_bytesAndRunes() {
	dish := "Künefe"
	fmt.Println(len(dish), utf8.RuneCountInString(dish))
	fmt.Printf("%d %q %q\n", dish[1], dish[:2], dish[:3])
	for i, r := range dish[:4] {
		fmt.Println(i, string(r), r)
	}
	// Output:
	// 7 6
	// 195 "K\xc3" "Kü"
	// 0 K 75
	// 1 ü 252
	// 3 n 110
}

// Shorten cuts s to at most n characters.
func Shorten(s string, n int) string {
	for i := range s {
		if n <= 0 {
			return s[:i]
		}
		n--
	}
	return s
}

func TestShorten(t *testing.T) {
	for _, tt := range []struct {
		s    string
		n    int
		want string
	}{
		{"Künefe", 2, "Kü"},
		{"Künefe", 6, "Künefe"},
		{"Künefe", 60, "Künefe"},
		{"", 3, ""},
		{"Künefe", 0, ""},
		{"Künefe", -1, ""},
	} {
		if got := Shorten(tt.s, tt.n); got != tt.want {
			t.Errorf("Shorten(%q, %d) = %q, want %q", tt.s, tt.n, got, tt.want)
		}
	}
}

func Example_cut() {
	zone, rest, found := strings.Cut("north:Wim:212", ":")
	fmt.Println(zone, rest, found)

	name, id, _ := strings.CutLast("north:Wim:212", ":")
	fmt.Println(name, id)
	// Output:
	// north Wim:212 true
	// north:Wim 212
}

func Example_splitSeq() {
	for name := range strings.SplitSeq("Wim, Aya, Joost", ", ") {
		if name == "Aya" {
			fmt.Println("Aya is on duty")
			break
		}
	}
	// Output: Aya is on duty
}

func Example_builder() {
	var b strings.Builder
	for i, name := range []string{"Wim", "Aya"} {
		if i > 0 {
			b.WriteString(", ")
		}
		fmt.Fprintf(&b, "%d %s", i+1, name)
	}
	fmt.Println(b.String())
	// Output: 1 Wim, 2 Aya
}

var names = strings.Split(strings.Repeat("Wim ", 5_000), " ")

func BenchmarkConcat(b *testing.B) {
	for b.Loop() {
		s := ""
		for _, n := range names {
			s += n
		}
	}
}

func BenchmarkBuilder(b *testing.B) {
	for b.Loop() {
		var s strings.Builder
		for _, n := range names {
			s.WriteString(n)
		}
		_ = s.String()
	}
}
