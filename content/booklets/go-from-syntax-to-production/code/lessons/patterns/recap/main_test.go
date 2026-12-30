package main

import (
	"regexp"
	"strings"
	"testing"
)

func TestRun(t *testing.T) {
	var b strings.Builder
	if err := run(&b); err != nil {
		t.Fatal(err)
	}
	got := regexp.MustCompile(`(?m)^ *[\d.]+s  `).ReplaceAllString(b.String(), "- ")
	want := `without a context
- Bram opens his recap
- Bram closes the app
- server: all 12 months are ready
with the context of the request
- Bram opens his recap
- Bram closes the app
- server: recap: February: context canceled
`
	if got != want {
		t.Errorf("got:\n%s\nwant:\n%s", got, want)
	}
}
