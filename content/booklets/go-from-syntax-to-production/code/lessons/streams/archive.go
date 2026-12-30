package streams

import (
	"archive/tar"
	"compress/gzip"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
)

// Unpack writes the regular files of a .tar.gz archive below root. It refuses
// archives that hold more than limit bytes once they are uncompressed.
func Unpack(root *os.Root, src io.Reader, limit int64) error {
	zr, err := gzip.NewReader(src)
	if err != nil {
		return fmt.Errorf("unpack: %w", err)
	}
	data := AtMost(zr, limit)
	tr := tar.NewReader(data)
	for {
		h, err := tr.Next()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return fmt.Errorf("unpack: %w", err)
		}
		if h.Typeflag != tar.TypeReg {
			continue // directories are made on demand, links are not wanted
		}
		// A sparse file is larger than its place in the archive, because the
		// holes never pass through gzip. The size in the header is the real one.
		if h.Size > limit {
			return fmt.Errorf("unpack %s: %w", h.Name, ErrTooLarge)
		}
		limit -= h.Size
		if err := unpackFile(root, h.Name, tr); err != nil {
			return fmt.Errorf("unpack: %w", err)
		}
	}
	// Reading to the end makes gzip compare its checksum.
	if _, err := io.Copy(io.Discard, data); err != nil {
		return fmt.Errorf("unpack: %w", err)
	}
	return nil
}

func unpackFile(root *os.Root, name string, src io.Reader) error {
	if err := root.MkdirAll(path.Dir(name), 0o755); err != nil {
		return err
	}
	f, err := root.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
	if err != nil {
		return err
	}
	_, err = io.Copy(f, src)
	return errors.Join(err, f.Close())
}
