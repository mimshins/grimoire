package generic

import (
	"bufio"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

// build returns what the compiler says about a package. It ignores success,
// because the callers look for a message that must be there.
func build(t *testing.T, dir string, args ...string) string {
	t.Helper()
	cmd := exec.Command("go", append([]string{"build", "-p=4"}, args...)...)
	cmd.Dir = dir
	out, _ := cmd.CombinedOutput()
	return string(out)
}

var declaredAt = regexp.MustCompile(` /\* with .*? \*/| \(declared at [^)]*\)`)

// TestBroken proves the compiler errors that the chapter prints.
func TestBroken(t *testing.T) {
	out := build(t, ".", "-gcflags=-e", "-tags=broken", "./broken")
	out = declaredAt.ReplaceAllString(out, "")

	files, err := filepath.Glob("broken/*.go")
	if err != nil || len(files) == 0 {
		t.Fatalf("no broken files: %v", err)
	}
	for _, name := range files {
		f, err := os.Open(name)
		if err != nil {
			t.Fatal(err)
		}
		defer f.Close()
		lines := bufio.NewScanner(f)
		for n := 1; lines.Scan(); n++ {
			if _, want, ok := strings.Cut(lines.Text(), "// ERROR: "); ok && !strings.Contains(out, want) {
				t.Errorf("%s:%d: the compiler didn't say %q", name, n, want)
			}
		}
		if err := lines.Err(); err != nil {
			t.Fatal(err)
		}
	}
	if t.Failed() {
		t.Log(out)
	}
}

// TestInterfaceMethod uses a temporary file, because gofmt can't read this one.
func TestInterfaceMethod(t *testing.T) {
	dir := t.TempDir()
	files := map[string]string{
		"go.mod": "module example.com/decoder\n\ngo 1.27.0\n",
		"decoder.go": `package decoder

type Decoder interface {
	Decode[T any]() (T, error)
}
`,
	}
	for name, text := range files {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(text), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("GOWORK", "off")
	want := "./decoder.go:4:8: interface method must have no type parameters"
	if out := build(t, dir); !strings.Contains(out, want) {
		t.Errorf("got %q, want %q", out, want)
	}
}

func TestOldLanguage(t *testing.T) {
	want := "generic method requires go1.27 or later (-lang was set to go1.26; check go.mod)"
	if out := build(t, ".", "-gcflags=-lang=go1.26", "."); !strings.Contains(out, want) {
		t.Errorf("got %q, want %q", out, want)
	}
}
