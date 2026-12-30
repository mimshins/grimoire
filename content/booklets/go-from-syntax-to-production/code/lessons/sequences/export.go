package sequences

import (
	"bufio"
	"errors"
	"fmt"
	"iter"
	"os"
	"strconv"
	"strings"
	"time"
)

// Export returns the shifts in a text export, in the order of the file.
// The first error ends the sequence.
func Export(path string) iter.Seq2[Shift, error] {
	return func(yield func(Shift, error) bool) {
		f, err := os.Open(path)
		if err != nil {
			yield(Shift{}, err)
			return
		}
		defer f.Close()

		lines := bufio.NewScanner(f)
		for lines.Scan() {
			s, err := parseShift(lines.Text())
			if !yield(s, err) || err != nil {
				return
			}
		}
		if err := lines.Err(); err != nil {
			yield(Shift{}, fmt.Errorf("%s: %w", path, err))
		}
	}
}

// ExportTooEarly closes the file before anybody has read from it.
func ExportTooEarly(path string) (iter.Seq2[Shift, error], error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()

	return func(yield func(Shift, error) bool) {
		lines := bufio.NewScanner(f)
		for lines.Scan() {
			s, err := parseShift(lines.Text())
			if !yield(s, err) || err != nil {
				return
			}
		}
		if err := lines.Err(); err != nil {
			yield(Shift{}, err)
		}
	}, nil
}

// parseShift reads a line like "88120;212;2023-03-04T17:00:00Z;7h30m".
func parseShift(line string) (Shift, error) {
	parts := strings.Split(line, ";")
	if len(parts) != 4 {
		return Shift{}, fmt.Errorf("shift %q has %d fields, want 4", line, len(parts))
	}
	id, idErr := strconv.Atoi(parts[0])
	courier, courierErr := strconv.Atoi(parts[1])
	start, startErr := time.Parse(time.RFC3339, parts[2])
	length, lengthErr := time.ParseDuration(parts[3])
	if err := errors.Join(idErr, courierErr, startErr, lengthErr); err != nil {
		return Shift{}, fmt.Errorf("shift %q: %w", line, err)
	}
	return Shift{ID: id, Courier: courier, Start: start, Length: length}, nil
}
