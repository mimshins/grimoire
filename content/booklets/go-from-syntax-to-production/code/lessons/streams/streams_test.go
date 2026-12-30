package streams

import (
	"archive/tar"
	"bufio"
	"bytes"
	"compress/gzip"
	"context"
	"encoding/csv"
	"errors"
	"io"
	"math"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/iotest"
	"testing/synctest"
)

func gunzip(t *testing.T, data []byte) string {
	t.Helper()
	zr, err := gzip.NewReader(bytes.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	text, err := io.ReadAll(zr)
	if err != nil {
		t.Fatal(err)
	}
	return string(text)
}

func TestExportsAgree(t *testing.T) {
	dir := t.TempDir()
	log, whole, stream := filepath.Join(dir, "log.csv"), filepath.Join(dir, "a.gz"), filepath.Join(dir, "b.gz")
	if err := Save(log, func(w io.Writer) error { return WriteLog(w, 1) }); err != nil {
		t.Fatal(err)
	}
	n, err := ExportWhole(whole, log)
	if err != nil {
		t.Fatal(err)
	}
	m, err := ExportFile(stream, log)
	if err != nil {
		t.Fatal(err)
	}
	if n != 30_000 || m != n {
		t.Errorf("exported %d and %d rows, want 30000", n, m)
	}
	a, _ := os.ReadFile(whole)
	b, _ := os.ReadFile(stream)
	if gunzip(t, a) != gunzip(t, b) {
		t.Error("the two exports differ")
	}
}

func TestExportReportsReadAndWriteErrors(t *testing.T) {
	broken := errors.New("disk on fire")
	src := io.MultiReader(strings.NewReader("a,b,c,d,e,f\n1,2,3,4,5,riding\n"), iotest.ErrReader(broken))
	if _, err := Export(io.Discard, src); !errors.Is(err, broken) {
		t.Errorf("reading: got %v", err)
	}
	src = strings.NewReader("a,b,c,d,e,f\n1,2,3,4,5,riding\n")
	if _, err := Export(failing{broken}, src); !errors.Is(err, broken) {
		t.Errorf("writing: got %v", err)
	}
}

type failing struct{ err error }

func (f failing) Write([]byte) (int, error) { return 0, f.err }

func TestSaveKeepsTheOldFile(t *testing.T) {
	name := filepath.Join(t.TempDir(), "on-duty.json")
	if err := os.WriteFile(name, []byte("[212]"), 0o644); err != nil {
		t.Fatal(err)
	}
	broken := errors.New("lost the database")
	err := Save(name, func(w io.Writer) error {
		io.WriteString(w, "[21")
		return broken
	})
	if !errors.Is(err, broken) {
		t.Errorf("got %v, want %v", err, broken)
	}
	if got, _ := os.ReadFile(name); string(got) != "[212]" {
		t.Errorf("file holds %q", got)
	}
	if entries, _ := os.ReadDir(filepath.Dir(name)); len(entries) != 1 {
		t.Errorf("left %v behind", entries)
	}
}

func TestExportRefusesBadLogs(t *testing.T) {
	for name, log := range map[string]string{"empty": "", "narrow": "a,b\n1,2\n"} {
		if _, err := Export(io.Discard, strings.NewReader(log)); err == nil {
			t.Errorf("%s: no error", name)
		}
		if _, err := ExportReader(strings.NewReader(log)).Read(make([]byte, 10)); err == nil || err == io.EOF {
			t.Errorf("%s: reader got %v", name, err)
		}
	}
}

func TestUploadClosesBodyWhenRequestFails(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		log := strings.NewReader("a,b,c,d,e,state\n1,2,3,4,5,riding\n")
		if _, err := upload(t.Context(), http.DefaultClient, "http://bad host/", log); err == nil {
			t.Error("no error")
		}
	})
}

func TestSaveSetsMode(t *testing.T) {
	name := filepath.Join(t.TempDir(), "secrets.env")
	if err := os.WriteFile(name, []byte("old"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := Save(name, func(w io.Writer) error { return nil }); err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(name)
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0o644 {
		t.Errorf("mode %v", info.Mode())
	}
}

func TestExportWrites(t *testing.T) {
	var log bytes.Buffer
	if err := WriteLog(&log, 1); err != nil {
		t.Fatal(err)
	}
	var direct, buffered meter
	if _, err := Export(&direct, bytes.NewReader(log.Bytes())); err != nil {
		t.Fatal(err)
	}
	out := bufio.NewWriter(&buffered)
	if _, err := Export(out, &log); err != nil {
		t.Fatal(err)
	}
	out.Flush()
	if direct.bytes != buffered.bytes || direct.writes < 10*buffered.writes {
		t.Errorf("direct %+v, buffered %+v", direct, buffered)
	}
}

func TestAtMostNoLimit(t *testing.T) {
	got, err := io.ReadAll(AtMost(strings.NewReader("abc"), math.MaxInt64))
	if err != nil || string(got) != "abc" {
		t.Errorf("got %q, %v", got, err)
	}
}

func TestAtMost(t *testing.T) {
	text := "Wim Dekker's papers are valid until 2027"
	if err := iotest.TestReader(AtMost(strings.NewReader(text), int64(len(text))), []byte(text)); err != nil {
		t.Error(err)
	}
	for _, src := range []io.Reader{strings.NewReader(text), iotest.OneByteReader(strings.NewReader(text))} {
		got, err := io.ReadAll(AtMost(src, 10))
		if !errors.Is(err, ErrTooLarge) || string(got) != text[:10] {
			t.Errorf("got %q and %v", got, err)
		}
	}
}

func TestUpload(t *testing.T) {
	var got string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		zr, err := gzip.NewReader(r.Body)
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		text, err := io.ReadAll(zr)
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		got = string(text)
	}))
	defer server.Close()

	log := "a,b,c,d,e,state\n1,2,3,4,5,riding\n1,2,3,4,5,break\n"
	resp, err := upload(t.Context(), server.Client(), server.URL, strings.NewReader(log))
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if want := "a,b,c,d,e,state\n1,2,3,4,5,riding\n"; got != want {
		t.Errorf("the server got %q, want %q", got, want)
	}

	damaged := strings.NewReader("a,b,c,d,e,state\n1,2\n")
	if _, err := upload(t.Context(), server.Client(), server.URL, damaged); !errors.Is(err, csv.ErrFieldCount) {
		t.Errorf("damaged log: got %v", err)
	}
}

func upload(ctx context.Context, client *http.Client, url string, log io.Reader) (*http.Response, error) {
	body := ExportReader(log)
	defer body.Close()
	req, err := http.NewRequestWithContext(ctx, http.MethodPut, url, body)
	if err != nil {
		return nil, err
	}
	return client.Do(req)
}

func TestUnpack(t *testing.T) {
	entry := func(name, text string) func(*tar.Writer) {
		return func(tw *tar.Writer) {
			tw.WriteHeader(&tar.Header{Name: name, Size: int64(len(text)), Mode: 0o644})
			io.WriteString(tw, text)
		}
	}
	link := func(tw *tar.Writer) {
		tw.WriteHeader(&tar.Header{Name: "out", Linkname: "..", Typeflag: tar.TypeSymlink})
	}
	archive := func(entries ...func(*tar.Writer)) []byte {
		var plain, buf bytes.Buffer
		tw := tar.NewWriter(&plain)
		for _, add := range entries {
			add(tw)
		}
		tw.Close()
		zw := gzip.NewWriter(&buf)
		zw.Write(bytes.ReplaceAll(plain.Bytes(), []byte("XNU.sparse"), []byte("GNU.sparse")))
		zw.Close()
		return buf.Bytes()
	}
	// A file of 200 MB that is one hole. The tar.Writer drops the records that
	// say so, so they get a false name here and the real one below.
	sparse := func(tw *tar.Writer) {
		tw.WriteHeader(&tar.Header{Name: "a.csv", Size: 512, Mode: 0o644, Format: tar.FormatPAX,
			PAXRecords: map[string]string{
				"XNU.sparse.major": "1", "XNU.sparse.minor": "0",
				"XNU.sparse.name": "a.csv", "XNU.sparse.realsize": "200000000",
			}})
		tw.Write(append([]byte("0\n"), make([]byte, 510)...))
	}
	flipped := archive(entry("a.csv", "1,2,3\n"))
	flipped[len(flipped)-5] ^= 1 // the last byte of the checksum

	for _, c := range []struct {
		name    string
		archive []byte
		want    string // part of the error
	}{
		{"good", archive(entry("2026-12/a.csv", "1,2,3\n")), ""},
		{"outside", archive(entry("../a.csv", "1,2,3\n")), "escapes"},
		{"absolute", archive(entry("/a.csv", "1,2,3\n")), "escapes"},
		{"through a link", archive(link, entry("out/a.csv", "1,2,3\n")), ""},
		{"large", archive(entry("a.csv", strings.Repeat("0", 1<<20))), "too large"},
		{"sparse", archive(sparse), "too large"},
		{"damaged", flipped, "checksum"},
		{"short", archive(entry("a.csv", "1,2,3\n"))[:40], "EOF"},
	} {
		t.Run(c.name, func(t *testing.T) {
			dir := filepath.Join(t.TempDir(), "in")
			if err := os.Mkdir(dir, 0o755); err != nil {
				t.Fatal(err)
			}
			root, err := os.OpenRoot(dir)
			if err != nil {
				t.Fatal(err)
			}
			defer root.Close()
			err = Unpack(root, bytes.NewReader(c.archive), 100_000)
			if (err == nil) != (c.want == "") || err != nil && !strings.Contains(err.Error(), c.want) {
				t.Errorf("got %v, want %q", err, c.want)
			}
			if entries, _ := os.ReadDir(dir); c.want == "too large" && len(entries) != 0 {
				t.Errorf("wrote %v", entries)
			}
			if _, err := os.Stat(filepath.Join(dir, "..", "a.csv")); err == nil {
				t.Error("a file landed outside")
			}
		})
	}
}
