package cli

import (
	"os"
	"path/filepath"
	"testing"
)

func TestSecretText(t *testing.T) {
	path := filepath.Join(t.TempDir(), "url")
	if err := os.WriteFile(path, []byte("postgres://u:pw@db/d\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	for name, tt := range map[string]struct {
		env  map[string]string
		want string
		fail bool
	}{
		"plain": {env: map[string]string{"DATABASE_URL": "x"}, want: "x"},
		"file":  {env: map[string]string{"DATABASE_URL_FILE": path}, want: "postgres://u:pw@db/d"},
		"both": {
			env: map[string]string{"DATABASE_URL": "x", "DATABASE_URL_FILE": path}, fail: true,
		},
		"missing": {env: map[string]string{"DATABASE_URL_FILE": path + "x"}, fail: true},
	} {
		got, err := SecretText(func(k string) string { return tt.env[k] }, "DATABASE_URL")
		if got != tt.want || (err != nil) != tt.fail {
			t.Errorf("%s: got %q, %v", name, got, err)
		}
	}
}
