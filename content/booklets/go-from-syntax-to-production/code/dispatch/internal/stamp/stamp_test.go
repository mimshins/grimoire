package stamp

import (
	"runtime/debug"
	"testing"
)

func TestDescribe(t *testing.T) {
	platform := []debug.BuildSetting{{Key: "GOOS", Value: "windows"}, {Key: "GOARCH", Value: "amd64"}}
	commit := append([]debug.BuildSetting{
		{Key: "vcs.revision", Value: "4f2c9e1b7a30d5c8e6f1a2b3c4d5e6f708192a3b"},
		{Key: "vcs.time", Value: "2026-12-15T09:30:00Z"},
	}, platform...)

	for name, tt := range map[string]struct {
		version  string
		settings []debug.BuildSetting
		want     string
	}{
		"built in the repository": {
			"v1.0.1", commit,
			"v1.0.1, commit 4f2c9e1b7a30 of 15 December 2026, go1.27.5 windows/amd64",
		},
		"built from a downloaded module": {
			"v1.0.1", platform,
			"v1.0.1, no commit recorded, go1.27.5 windows/amd64",
		},
		"built from a list of files": {
			"", platform,
			"no version, no commit recorded, go1.27.5 windows/amd64",
		},
	} {
		info := &debug.BuildInfo{
			GoVersion: "go1.27.5",
			Main:      debug.Module{Path: "example.com/dispatch", Version: tt.version},
			Settings:  tt.settings,
		}
		if got := describe(info); got != tt.want {
			t.Errorf("%s: %q, want %q", name, got, tt.want)
		}
	}
}
