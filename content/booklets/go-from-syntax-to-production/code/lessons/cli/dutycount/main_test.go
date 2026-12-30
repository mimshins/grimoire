package main

import (
	"strings"
	"testing"
)

func TestRun(t *testing.T) {
	const list = "206 east\n212 centre\nthanks!\n217 south\n222 south\n"
	for name, tt := range map[string]struct {
		args           []string
		code           int
		stdout, stderr string
	}{
		"table": {nil, 0,
			"ZONE    COURIERS\ncentre  1\neast    1\nsouth   2\n",
			"stdin:3: no zone in \"thanks!\", skipped\n"},
		"json": {[]string{"--json", "-"}, 0,
			`{"centre":1,"east":1,"south":2}` + "\n",
			"stdin:3: no zone in \"thanks!\", skipped\n"},
		"help": {[]string{"--help"}, 0, "Usage of dutycount:\n  -json\n    \tprint the counts as JSON\n", ""},
		"wrong flag": {[]string{"--nope"}, 2, "",
			"flag provided but not defined: -nope\n" +
				"Usage of dutycount:\n  -json\n    \tprint the counts as JSON\n"},
		"no such file": {[]string{"nope"}, 1, "",
			"dutycount: open nope: no such file or directory\n"},
	} {
		t.Run(name, func(t *testing.T) {
			var stdout, stderr strings.Builder
			code := run(tt.args, strings.NewReader(list), &stdout, &stderr)
			if code != tt.code || stdout.String() != tt.stdout || stderr.String() != tt.stderr {
				t.Errorf("exit %d\nstdout %q\nstderr %q", code, &stdout, &stderr)
			}
		})
	}
}
