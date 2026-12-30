package main

import (
	"debug/buildinfo"
	"runtime/debug"
	"slices"
	"testing"
)

func TestDiff(t *testing.T) {
	a := &buildinfo.BuildInfo{
		GoVersion: "go1.27.2",
		Main:      debug.Module{Path: "example.com/dispatch", Version: "v1.0.0"},
		Deps:      []*debug.Module{{Path: "example.com/money", Version: "v1.1.0", Replace: &debug.Module{Path: "../money"}}},
		Settings:  []debug.BuildSetting{{Key: "GOOS", Value: "linux"}},
	}
	b := &buildinfo.BuildInfo{
		GoVersion: "go1.27.5",
		Main:      debug.Module{Path: "example.com/dispatch", Version: "v1.0.0"},
		Deps:      []*debug.Module{{Path: "example.com/money", Version: "v1.1.0"}},
		Settings:  []debug.BuildSetting{{Key: "GOOS", Value: "linux"}, {Key: "-trimpath", Value: "true"}},
	}
	want := []string{
		`build -trimpath: "", "true"`,
		`dep example.com/money: "v1.1.0 => ../money ", "v1.1.0"`,
		`go: "go1.27.2", "go1.27.5"`,
	}
	if got := diff(a, b); !slices.Equal(got, want) {
		t.Errorf("got %q, want %q", got, want)
	}
	if got := diff(a, a); len(got) != 0 {
		t.Errorf("a program differs from itself: %q", got)
	}
}
