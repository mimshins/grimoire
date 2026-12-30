package main

import (
	"bytes"
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"slices"
	"testing"
)

func Example_syntax() {
	src := `package offer

const (
	Unknown State = iota
	Open
	Withdrawn
)`
	f, err := parser.ParseFile(token.NewFileSet(), "state.go", src, 0)
	if err != nil {
		fmt.Println(err)
		return
	}
	for node := range ast.Preorder(f) {
		if c, ok := node.(*ast.ValueSpec); ok {
			fmt.Println(c.Names[0], c.Type, len(c.Values))
		}
	}
	// Output:
	// Unknown State 1
	// Open <nil> 0
	// Withdrawn <nil> 0
}

func TestUpToDate(t *testing.T) {
	want, err := generate("../offer", []string{"State", "Zone"})
	if err != nil {
		t.Fatal(err)
	}
	have, err := os.ReadFile(filepath.Join("../offer", output))
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(have, want) {
		t.Errorf("%s is out of date: run go generate ./reflection/offer", output)
	}
}

// write makes a package of one file and returns its directory.
func write(t *testing.T, src string) string {
	t.Helper()
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "p.go"), []byte(src), 0o644); err != nil {
		t.Fatal(err)
	}
	return dir
}

func TestConstants(t *testing.T) {
	dir := write(t, `package p

import "time"

type Level int

const (
	Low Level = iota
	High
	Default = Low
)

const Top = Level(9)

type Mood string

const (
	Calm  Mood = "calm"
	Quiet Mood = "calm"
	Busy  Mood = "busy"
)

type Limit time.Duration

const (
	Few  Limit = 1
	Many Limit = Limit(time.Second)
	Most       = Many + Limit(time.Minute)
)

var all = LevelValues() // not written yet
`)
	pkg, err := load(dir)
	if err != nil {
		t.Fatal(err)
	}
	for name, want := range map[string][]string{
		"Level": {"Low", "High", "Top"},
		"Mood":  {"Calm", "Busy"},
		"Limit": {"Few", "Many", "Most"},
	} {
		if got, err := constantsOf(pkg, name); err != nil || !slices.Equal(got, want) {
			t.Errorf("%s: got %v, %v, want %v", name, got, err, want)
		}
	}
	if _, err := generate(dir, []string{"Speed"}); err == nil {
		t.Error("a type that doesn't exist was accepted")
	}
}

func TestRefusesWhatItCannotWorkOut(t *testing.T) {
	for _, constant := range []string{"Odd Level = Level(nowhere.Thing)", "Odd = Low + nowhere.Thing"} {
		dir := write(t, `package p

import "example.com/nowhere"

type Level int

const Low Level = 0
const `+constant)
		_, err := generate(dir, []string{"Level"})
		if got, want := fmt.Sprint(err), "can't work out the constant Odd"; got != want {
			t.Errorf("%s: got %q, want %q", constant, got, want)
		}
	}
}
