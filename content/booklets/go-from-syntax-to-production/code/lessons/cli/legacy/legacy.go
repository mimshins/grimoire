//go:build unix

// Package legacy runs Marit's payout script.
package legacy

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"syscall"
	"time"
)

// Glued builds a command line out of text, and a shell takes it apart again.
func Glued(script, zone string) *exec.Cmd {
	return exec.Command("sh", "-c", script+" --zone "+zone)
}

// Payments runs the script for one zone and returns what it printed.
func Payments(ctx context.Context, script, zone string) ([]byte, error) {
	ctx, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()

	cmd := exec.CommandContext(ctx, script, "--zone="+zone)
	cmd.Env = []string{"PATH=" + os.Getenv("PATH")}
	cmd.Cancel = func() error { return cmd.Process.Signal(syscall.SIGTERM) }
	cmd.WaitDelay = 5 * time.Second

	out, err := cmd.Output()
	if err == nil {
		return out, nil
	}
	if ctx.Err() != nil {
		return nil, fmt.Errorf("%s: %w", script, context.Cause(ctx))
	}
	if exit, ok := errors.AsType[*exec.ExitError](err); ok {
		return nil, fmt.Errorf("%s: %w: %s",
			script, err, bytes.TrimSpace(exit.Stderr))
	}
	return nil, err // it names the script already
}
