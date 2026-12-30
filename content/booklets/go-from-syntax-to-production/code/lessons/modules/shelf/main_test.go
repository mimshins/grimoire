package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

// shop is a copy of one of the sample modules that buys from a shelf of its
// own, without a network.
type shop struct {
	t   *testing.T
	dir string
	env []string
}

func open(t *testing.T, sample string) shop {
	t.Helper()
	shelf := t.TempDir()
	if err := write(shelf, releases); err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	if err := os.CopyFS(dir, os.DirFS(filepath.Join("..", sample))); err != nil {
		t.Fatal(err)
	}
	return shop{t, dir, append(os.Environ(),
		"GOPROXY=file://"+filepath.ToSlash(shelf),
		"GONOSUMDB=example.com",
		"GOMODCACHE="+t.TempDir(),
		"GOFLAGS=-modcacherw", // so that the test can delete it
		"GOENV=off", "GOWORK=off", "GOTOOLCHAIN=local",
	)}
}

// run calls the go command and returns everything it printed.
func (s shop) run(args ...string) (string, error) {
	cmd := exec.CommandContext(s.t.Context(), "go", args...)
	cmd.Dir, cmd.Env = s.dir, s.env
	out, err := cmd.CombinedOutput()
	return string(out), err
}

func (s shop) must(args ...string) string {
	s.t.Helper()
	out, err := s.run(args...)
	if err != nil {
		s.t.Fatalf("go %s: %v\n%s", strings.Join(args, " "), err, out)
	}
	return out
}

func TestSelection(t *testing.T) {
	const selected = "{{if not .Main}}{{.Path}} {{.Version}}{{end}}"
	for _, tt := range []struct {
		name  string
		steps [][]string
		want  string // the build list, without example.com/
		says  string
	}{
		{
			name: "as required",
			want: "eta v1.2.0, geo v1.4.0, units v1.2.0, zones v1.1.0",
			says: "1,8 km, 8 min\n",
		},
		{
			name:  "units raised",
			steps: [][]string{{"get", "example.com/units@v1.3.0"}},
			want:  "eta v1.2.0, geo v1.4.0, units v1.3.0, zones v1.1.0",
			says:  "1.8 km, 8 min\n",
		},
		{
			name: "units v1.2.0 excluded",
			steps: [][]string{
				{"mod", "edit", "-exclude=example.com/units@v1.2.0"},
				{"mod", "tidy"},
			},
			want: "eta v1.2.0, geo v1.4.0, units v1.1.0, zones v1.1.0",
			says: "1.8 km, 8 min\n",
		},
		{
			name:  "zones raised",
			steps: [][]string{{"get", "example.com/zones@v1.2.0"}},
			want:  "eta v1.2.0, geo v1.4.0, units v1.2.0, zones v1.2.0",
			says:  "1,8 km, 8 min\n",
		},
	} {
		t.Run(tt.name, func(t *testing.T) {
			s := open(t, "nearby")
			s.must("mod", "tidy")
			for _, step := range tt.steps {
				s.must(step...)
			}
			list := strings.Fields(strings.ReplaceAll(
				s.must("list", "-m", "-f", selected, "all"), "example.com/", ""))
			var got []string
			for i := 0; i+1 < len(list); i += 2 {
				got = append(got, list[i]+" "+list[i+1])
			}
			if got := strings.Join(got, ", "); got != tt.want {
				t.Errorf("build list = %s, want %s", got, tt.want)
			}
			if got := s.must("run", "."); got != tt.says {
				t.Errorf("nearby prints %q, want %q", got, tt.says)
			}
		})
	}
}

func TestDowngradeRemovesZones(t *testing.T) {
	s := open(t, "nearby")
	s.must("mod", "tidy")
	out := s.must("get", "example.com/units@v1.1.0")
	if !strings.Contains(out, "removed example.com/zones v1.1.0") {
		t.Errorf("go get printed %q, want it to remove zones", out)
	}
}

func TestFriday(t *testing.T) {
	s := open(t, "friday")
	s.must("mod", "edit", "-go=1.27.0") // the test may run on an older patch
	fails := func(want string) {
		t.Helper()
		if out, err := s.run("build", "."); err == nil || !strings.Contains(out, want) {
			t.Errorf("go build printed %q, want %q", out, want)
		}
	}
	fails("replacement directory ../geo does not exist")
	s.must("mod", "edit", "-dropreplace=example.com/geo")
	fails("missing go.sum entry")
	s.must("mod", "tidy")
	if got := s.must("run", "."); got != "1.5 km\n" {
		t.Errorf("friday prints %q", got)
	}
}

// -u=patch must get past a proxy that doesn't have the module.
func TestPatchBehindEmptyShelf(t *testing.T) {
	s := open(t, "nearby")
	s.must("mod", "tidy")
	s.must("get", "example.com/geo@v1.5.0")
	if got := s.must("run", "."); !strings.HasSuffix(got, " km, 6 min\n") {
		t.Errorf("with geo v1.5.0, nearby prints %q, want 6 min", got)
	}
	for i, v := range s.env {
		if shelf, ok := strings.CutPrefix(v, "GOPROXY="); ok {
			s.env[i] = "GOPROXY=file://" + filepath.ToSlash(t.TempDir()) + "|" + shelf
		}
	}
	out := s.must("get", "-u=patch", "./...")
	if !strings.Contains(out, "example.com/geo v1.5.0 => v1.5.1") {
		t.Errorf("go get printed %q, want geo v1.5.1", out)
	}
}
