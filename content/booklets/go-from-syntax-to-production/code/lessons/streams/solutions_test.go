package streams

import (
	"bufio"
	"bytes"
	"cmp"
	"compress/gzip"
	"encoding/csv"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"testing/fstest"
	"testing/iotest"
	"testing/synctest"
	"time"
)

// The solutions of the exercises, explained in appendix A.

// Exercise 1.

func Head(dst io.Writer, src io.Reader, n int) error {
	zr, err := gzip.NewReader(src)
	if err != nil {
		return err
	}
	in := bufio.NewScanner(zr)
	for ; n > 0 && in.Scan(); n-- {
		if _, err := fmt.Fprintln(dst, in.Text()); err != nil {
			return err
		}
	}
	return in.Err()
}

func TestHead(t *testing.T) {
	var file bytes.Buffer
	zw := gzip.NewWriter(&file)
	if err := WriteLog(zw, 1); err != nil {
		t.Fatal(err)
	}
	zw.Close()

	size := file.Len()
	var seen meter
	var out strings.Builder
	if err := Head(&out, io.TeeReader(&file, &seen), 2); err != nil {
		t.Fatal(err)
	}
	want := "shift,courier,name,zone,at,state,order,lat,lng\n" +
		"1000,200,Aya Aksoy,centre,2026-12-01T12:00:00Z,riding,1000000,52.09000,5.12000\n"
	if out.String() != want {
		t.Errorf("got %q", out.String())
	}
	t.Logf("read %d of %d bytes", seen.bytes, size)
	if seen.bytes > size/2 {
		t.Errorf("read %d of %d bytes", seen.bytes, size)
	}
}

// Exercise 2.

type progress struct {
	dots      io.Writer
	bytes, mb int
}

func (p *progress) Write(b []byte) (int, error) {
	p.bytes += len(b)
	for ; p.mb < p.bytes/1_000_000; p.mb++ {
		fmt.Fprint(p.dots, ".")
	}
	return len(b), nil
}

func TestProgress(t *testing.T) {
	var log bytes.Buffer
	if err := WriteLog(&log, 1); err != nil {
		t.Fatal(err)
	}
	want := strings.Repeat(".", log.Len()/1_000_000)
	var dots strings.Builder
	if _, err := Export(io.Discard, io.TeeReader(&log, &progress{dots: &dots})); err != nil {
		t.Fatal(err)
	}
	if dots.String() != want {
		t.Errorf("got %q, want %q", dots.String(), want)
	}
}

// Exercise 3.

func saveNotes(name string, notes []string) error {
	return Save(name, func(w io.Writer) error {
		out := bufio.NewWriter(w)
		for _, note := range notes {
			fmt.Fprintln(out, note)
		}
		return out.Flush()
	})
}

func TestSaveNotes(t *testing.T) {
	name := filepath.Join(t.TempDir(), "notes.txt")
	if err := saveNotes(name, []string{"Joost is late", "Wim takes the north"}); err != nil {
		t.Fatal(err)
	}
	got, err := os.ReadFile(name)
	if err != nil || string(got) != "Joost is late\nWim takes the north\n" {
		t.Errorf("got %q, %v", got, err)
	}
}

// Exercise 4.

type upper struct{ r io.Reader }

func (u upper) Read(p []byte) (int, error) {
	n, err := u.r.Read(p)
	for i, c := range p[:n] {
		if 'a' <= c && c <= 'z' {
			p[i] = c - 'a' + 'A'
		}
	}
	return n, err
}

func TestUpper(t *testing.T) {
	text := strings.Repeat("wim takes the north. künefe. ", 300)
	want := strings.ReplaceAll(strings.ToUpper(text), "Ü", "ü")
	if err := iotest.TestReader(upper{strings.NewReader(text)}, []byte(want)); err != nil {
		t.Error(err)
	}
}

// Exercise 5.

const risky = "=+-@\t\r\n"

func Sheet(w io.Writer, rows [][]string) error {
	if _, err := io.WriteString(w, "\ufeff"); err != nil {
		return err
	}
	out := csv.NewWriter(w)
	out.Comma = ';'
	for _, row := range rows {
		row = slices.Clone(row)
		for i, field := range row {
			if field != "" && strings.ContainsRune(risky, rune(field[0])) {
				row[i] = "\t" + field
			}
		}
		if err := out.Write(row); err != nil {
			return err
		}
	}
	out.Flush()
	return out.Error()
}

func TestSheet(t *testing.T) {
	var got strings.Builder
	err := Sheet(&got, [][]string{{"name", "note"}, {"Wim", "=HYPERLINK(1)"}, {"Haas; Hana", "ok"}})
	want := "\ufeffname;note\nWim;\"\t=HYPERLINK(1)\"\n\"Haas; Hana\";ok\n"
	if err != nil || got.String() != want {
		t.Errorf("got %q, %v", got.String(), err)
	}
}

// Exercise 6.

func Newest(fsys fs.FS) (string, error) {
	var newest string
	var changed time.Time
	visit := func(name string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() || path.Ext(name) != ".gz" {
			return nil
		}
		info, err := d.Info()
		if errors.Is(err, fs.ErrNotExist) {
			return nil // removed since the directory was read
		}
		if err != nil {
			return err
		}
		if newest == "" || info.ModTime().After(changed) {
			newest, changed = name, info.ModTime()
		}
		return nil
	}
	if err := fs.WalkDir(fsys, ".", visit); err != nil {
		return "", err
	}
	if newest == "" {
		return "", fmt.Errorf("find export: %w", fs.ErrNotExist)
	}
	return newest, nil
}

func TestNewest(t *testing.T) {
	at := time.Date(2027, 1, 12, 3, 0, 0, 0, time.UTC)
	exports := fstest.MapFS{
		"2026-12/shifts.csv.gz": {ModTime: at},
		"2027-01/shifts.csv.gz": {ModTime: at.Add(-time.Hour)},
		"2027-01/notes.txt":     {ModTime: at.Add(time.Hour)},
	}
	if got, err := Newest(exports); err != nil || got != "2026-12/shifts.csv.gz" {
		t.Errorf("got %q, %v", got, err)
	}
	if _, err := Newest(fstest.MapFS{}); !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("empty: got %v", err)
	}
}

// Exercise 7.

type endless struct{ row string }

func (e endless) Read(p []byte) (int, error) {
	if len(p) < len(e.row) {
		return 0, io.ErrShortBuffer
	}
	return copy(p, e.row), nil
}

func TestExportStopsWhenClosed(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		export := ExportReader(endless{"1,2,3,4,5,riding\n"})
		if _, err := export.Read(make([]byte, 100)); err != nil {
			t.Fatal(err)
		}
		export.Close()
	})
}

// Exercise 8.

func SortLog(dst io.Writer, src io.Reader, rowsAtOnce int) error {
	dir, err := os.MkdirTemp("", "sortlog")
	if err != nil {
		return err
	}
	defer os.RemoveAll(dir)

	in := csv.NewReader(src)
	head, err := in.Read()
	if err != nil {
		return err
	}
	var runs []*run
	defer func() {
		for _, r := range runs {
			r.file.Close()
		}
	}()
	for done := false; !done; {
		var rows [][]string
		for len(rows) < rowsAtOnce {
			row, err := in.Read()
			if errors.Is(err, io.EOF) {
				done = true
				break
			}
			if err != nil {
				return err
			}
			rows = append(rows, row)
		}
		slices.SortStableFunc(rows, byCourier)
		r, err := newRun(dir, rows)
		if err != nil {
			return err
		}
		runs = append(runs, r)
	}
	return merge(dst, head, runs)
}

func byCourier(a, b []string) int { return cmp.Compare(a[1], b[1]) }

// A run is a sorted part of the log in a file, and the next row of it.
type run struct {
	file *os.File
	in   *csv.Reader
	next []string // nil at the end
}

func newRun(dir string, rows [][]string) (*run, error) {
	f, err := os.CreateTemp(dir, "run")
	if err != nil {
		return nil, err
	}
	r := &run{file: f, in: csv.NewReader(f)}
	err = csv.NewWriter(f).WriteAll(rows)
	if err == nil {
		_, err = f.Seek(0, io.SeekStart)
	}
	if err == nil {
		err = r.advance()
	}
	if err != nil {
		f.Close()
		return nil, err
	}
	return r, nil
}

func (r *run) advance() error {
	row, err := r.in.Read()
	if errors.Is(err, io.EOF) {
		row, err = nil, nil
	}
	r.next = row
	return err
}

func merge(dst io.Writer, head []string, runs []*run) error {
	out := csv.NewWriter(dst)
	if err := out.Write(head); err != nil {
		return err
	}
	for {
		var first *run
		for _, r := range runs {
			if r.next != nil && (first == nil || byCourier(r.next, first.next) < 0) {
				first = r
			}
		}
		if first == nil {
			out.Flush()
			return out.Error()
		}
		if err := out.Write(first.next); err != nil {
			return err
		}
		if err := first.advance(); err != nil {
			return err
		}
	}
}

func TestSortLog(t *testing.T) {
	var log, sorted bytes.Buffer
	if err := WriteLog(&log, 1); err != nil {
		t.Fatal(err)
	}
	rows, err := csv.NewReader(bytes.NewReader(log.Bytes())).ReadAll()
	if err != nil {
		t.Fatal(err)
	}
	if err := SortLog(&sorted, &log, 5000); err != nil {
		t.Fatal(err)
	}
	got, err := csv.NewReader(&sorted).ReadAll()
	if err != nil {
		t.Fatal(err)
	}
	slices.SortStableFunc(rows[1:], byCourier)
	if !slices.EqualFunc(rows, got, slices.Equal) {
		t.Error("not the same as sorting in memory")
	}
}
