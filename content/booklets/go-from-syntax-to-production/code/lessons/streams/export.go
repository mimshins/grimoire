package streams

import (
	"bufio"
	"bytes"
	"compress/gzip"
	"encoding/csv"
	"errors"
	"fmt"
	"io"
	"os"
	"slices"
)

// ExportWhole writes the insured minutes of the log src to dst, compressed. It
// holds all of them in memory on the way.
func ExportWhole(dst, src string) (int, error) {
	data, err := os.ReadFile(src)
	if err != nil {
		return 0, fmt.Errorf("read shift log: %w", err)
	}
	rows, err := csv.NewReader(bytes.NewReader(data)).ReadAll()
	if err != nil {
		return 0, fmt.Errorf("parse shift log: %w", err)
	}
	insured := slices.DeleteFunc(rows, func(row []string) bool {
		return row[stateColumn] == "break"
	})

	if len(rows) == 0 || len(rows[0]) <= stateColumn {
		return 0, fmt.Errorf("shift log has no usable header: %w", csv.ErrFieldCount)
	}

	var text, zipped bytes.Buffer
	if err := csv.NewWriter(&text).WriteAll(insured); err != nil {
		return 0, fmt.Errorf("format export: %w", err)
	}
	zw := gzip.NewWriter(&zipped)
	if _, err := zw.Write(text.Bytes()); err != nil {
		return 0, fmt.Errorf("compress export: %w", err)
	}
	if err := zw.Close(); err != nil {
		return 0, fmt.Errorf("compress export: %w", err)
	}
	if err := os.WriteFile(dst, zipped.Bytes(), 0o644); err != nil {
		return 0, fmt.Errorf("write export: %w", err)
	}
	return len(insured) - 1, nil // the first row is the header
}

// Export writes the insured minutes of the log src to dst, compressed, one row
// at a time.
func Export(dst io.Writer, src io.Reader) (int, error) {
	in := csv.NewReader(src)
	in.ReuseRecord = true
	zw := gzip.NewWriter(dst)
	out := csv.NewWriter(zw)

	head, err := in.Read()
	if err != nil {
		return 0, fmt.Errorf("read shift log header: %w", err)
	}
	if len(head) <= stateColumn {
		return 0, fmt.Errorf("shift log has %d columns: %w",
			len(head), csv.ErrFieldCount)
	}
	if err := out.Write(head); err != nil {
		return 0, fmt.Errorf("write export: %w", err)
	}

	insured := 0
	for {
		row, err := in.Read()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return 0, fmt.Errorf("read shift log: %w", err)
		}
		if row[stateColumn] == "break" {
			continue
		}
		if err := out.Write(row); err != nil {
			return 0, fmt.Errorf("write export: %w", err)
		}
		insured++
	}

	out.Flush()
	if err := out.Error(); err != nil {
		return 0, fmt.Errorf("write export: %w", err)
	}
	if err := zw.Close(); err != nil {
		return 0, fmt.Errorf("finish export: %w", err)
	}
	return insured, nil
}

// ExportFile is Export for files. The export appears only when it is complete.
func ExportFile(dst, src string) (int, error) {
	in, err := os.Open(src)
	if err != nil {
		return 0, fmt.Errorf("open shift log: %w", err)
	}
	defer in.Close()

	var insured int
	err = Save(dst, func(w io.Writer) error {
		out := bufio.NewWriter(w)
		var err error
		if insured, err = Export(out, in); err != nil {
			return err
		}
		return out.Flush()
	})
	if err != nil {
		return 0, fmt.Errorf("save %s: %w", dst, err)
	}
	return insured, nil
}
