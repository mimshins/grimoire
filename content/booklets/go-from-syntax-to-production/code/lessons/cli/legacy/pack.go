//go:build unix

package legacy

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
)

// Pack compresses the file name into name.gz. It is the answer to exercise 5.
func Pack(ctx context.Context, name string) (err error) {
	in, err := os.Open(name)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.Create(name + ".gz")
	if err != nil {
		return err
	}
	defer func() {
		err = errors.Join(err, out.Close())
		if err != nil {
			os.Remove(out.Name()) // half a file is worse than none
		}
	}()

	cmd := exec.CommandContext(ctx, "gzip", "-c")
	cmd.Stdin, cmd.Stdout, cmd.Stderr = in, out, os.Stderr
	if err := cmd.Run(); err != nil {
		return fmt.Errorf("gzip %q: %w", name, err)
	}
	return nil
}
