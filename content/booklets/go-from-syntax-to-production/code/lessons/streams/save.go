package streams

import (
	"errors"
	"io"
	"os"
	"path/filepath"
)

// Save replaces the file name with what write produces. When anything fails,
// the old file stays as it was.
func Save(name string, write func(io.Writer) error) error {
	tmp, err := os.CreateTemp(filepath.Dir(name), "."+filepath.Base(name)+".*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name()) // finds nothing once the file is renamed
	defer tmp.Close()           // for the early return

	if err := write(tmp); err != nil {
		return err
	}
	if err := errors.Join(tmp.Chmod(0o644), tmp.Sync(), tmp.Close()); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), name)
}
