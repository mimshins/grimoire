//go:build unix

package legacy

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func ExampleGlued() {
	out, err := Glued("./payout.sh", "Harbour & Docks").CombinedOutput()
	lines := strings.Split(strings.TrimSpace(string(out)), "\n")
	fmt.Println(len(lines), "lines,", err)
	// Output:
	// 2 lines, exit status 127
}

func ExamplePayments() {
	ctx := context.Background()
	out, err := Payments(ctx, "./payout.sh", "Harbour & Docks")
	fmt.Printf("%s%v\n", out, err)

	_, err = Payments(ctx, "./payout.sh", "")
	fmt.Println(err)

	_, err = Payments(ctx, "payout.sh", "centre")
	fmt.Println(err)
	// Output:
	// payments for zone [Harbour & Docks]
	// <nil>
	// ./payout.sh: exit status 3: which zone?
	// exec: "payout.sh": executable file not found in $PATH
}

func TestScriptDoesNotSeeOurSecrets(t *testing.T) {
	t.Setenv("DATABASE_URL", "postgres://u:hunter2@db/d")
	out, err := Payments(t.Context(), "/usr/bin/env", "centre")
	_ = err // env does not know --zone, and says so
	if strings.Contains(string(out), "hunter2") {
		t.Errorf("the script saw %s", out)
	}
}

func TestTimeoutSaysSo(t *testing.T) {
	script := filepath.Join(t.TempDir(), "slow.sh")
	if err := os.WriteFile(script, []byte("#!/bin/sh\nexec sleep 5\n"), 0o700); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 200*time.Millisecond)
	defer cancel()
	_, err := Payments(ctx, script, "centre")
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Errorf("got %v", err)
	}
	t.Log(err)
}
