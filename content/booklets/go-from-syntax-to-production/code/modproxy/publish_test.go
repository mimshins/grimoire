package main

import (
	"archive/zip"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

// testModule writes a module with a second module and a stray file inside it.
func testModule(t *testing.T, path string) string {
	t.Helper()
	dir := t.TempDir()
	for name, text := range map[string]string{
		"go.mod":     "module " + path + "\n\ngo 1.21\n",
		"fare.go":    "package fare\n",
		"v2/go.mod":  "module " + path + "/v2\n",
		"v2/fare.go": "package fare\n",
		".git/HEAD":  "ref: refs/heads/main\n",
	} {
		file := filepath.Join(dir, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(file, []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	return dir
}

func TestPublishLeavesOutOtherModules(t *testing.T) {
	proxy := t.TempDir()
	dir := testModule(t, "example.com/fare")
	if _, err := publish(proxy, dir, "v1.0.0", time.Now()); err != nil {
		t.Fatal(err)
	}
	r, err := zip.OpenReader(filepath.Join(proxy, "example.com/fare/@v/v1.0.0.zip"))
	if err != nil {
		t.Fatal(err)
	}
	defer r.Close()
	var got []string
	for _, f := range r.File {
		got = append(got, f.Name)
	}
	slices.Sort(got)
	want := []string{"example.com/fare@v1.0.0/fare.go", "example.com/fare@v1.0.0/go.mod"}
	if !slices.Equal(got, want) {
		t.Errorf("zip holds %q, want %q", got, want)
	}
}

func TestPublishTwice(t *testing.T) {
	proxy, dir := t.TempDir(), testModule(t, "example.com/fare")
	if _, err := publish(proxy, dir, "v1.0.0", time.Now()); err != nil {
		t.Fatal(err)
	}
	if _, err := publish(proxy, dir, "v1.0.0", time.Now()); !errors.Is(err, errPublished) {
		t.Errorf("second publish: %v, want errPublished", err)
	}
}

func TestPublishChecksVersion(t *testing.T) {
	dir := testModule(t, "example.com/fare")
	for _, version := range []string{"v2.0.0", "1.0.0", "v1.0", "latest"} {
		if _, err := publish(t.TempDir(), dir, version, time.Now()); err == nil {
			t.Errorf("publish(%q) succeeded", version)
		}
	}
}

// TestGoCommand asks the go command itself, which is the only judge that counts.
func TestGoCommand(t *testing.T) {
	proxy := t.TempDir()
	dir := testModule(t, "example.com/Fare") // an uppercase letter is escaped
	for _, version := range []string{"v1.0.0", "v1.1.0"} {
		if _, err := publish(proxy, dir, version, time.Now()); err != nil {
			t.Fatal(err)
		}
	}
	cmd := exec.Command("go", "mod", "download", "-json", "example.com/Fare@latest")
	cmd.Dir = t.TempDir()
	cmd.Env = append(os.Environ(),
		"GOPROXY=file://"+filepath.ToSlash(proxy), "GONOSUMDB=example.com",
		"GOMODCACHE="+t.TempDir(), "GOFLAGS=-modcacherw", "GOWORK=off",
		"GOTOOLCHAIN=local",
	)
	out, err := cmd.CombinedOutput()
	if err != nil || !strings.Contains(string(out), `"Version": "v1.1.0"`) {
		t.Errorf("go mod download: %v\n%s", err, out)
	}
}
