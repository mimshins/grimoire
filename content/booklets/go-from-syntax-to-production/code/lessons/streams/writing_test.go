package streams

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/csv"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
)

func Example_gzipWithoutClose() {
	var file bytes.Buffer
	zw := gzip.NewWriter(&file)
	fmt.Fprintln(zw, "212,Wim Dekker,riding")
	fmt.Println(file.Len(), "bytes")

	zr, err := gzip.NewReader(&file)
	if err != nil {
		fmt.Println(err)
		return
	}
	text, err := io.ReadAll(zr)
	fmt.Printf("%q %v\n", text, err)
	// Output:
	// 10 bytes
	// "" unexpected EOF
}

func Example_closeOrder() {
	var file bytes.Buffer
	zw := gzip.NewWriter(&file)
	out := csv.NewWriter(zw)
	out.Write([]string{"212", "Wim Dekker", "riding"})
	zw.Close()
	out.Flush()
	fmt.Println(out.Error())
	zr, _ := gzip.NewReader(&file)
	data, err := io.ReadAll(zr)
	fmt.Printf("%q %v\n", data, err)
	// Output:
	// flate: closed writer
	// "" <nil>
}

func Example_checksum() {
	src := strings.NewReader("212,Wim Dekker,riding\n")
	var file bytes.Buffer
	sum := sha256.New()

	n, err := io.Copy(io.MultiWriter(&file, sum), src)
	if err != nil {
		fmt.Println(err)
		return
	}
	fmt.Printf("%d bytes, sha256 %x...\n", n, sum.Sum(nil)[:6])
	// Output: 22 bytes, sha256 ffa1cba12e98...
}

func Example_tee() {
	src := strings.NewReader("212,Wim Dekker,riding\n")
	sum := sha256.New()

	in := csv.NewReader(io.TeeReader(src, sum))
	rows, err := in.ReadAll()
	if err != nil {
		fmt.Println(err)
		return
	}
	fmt.Printf("%d row, sha256 %x...\n", len(rows), sum.Sum(nil)[:6])
	// Output: 1 row, sha256 ffa1cba12e98...
}

func Example_teeStoppedEarly() {
	var log, seen bytes.Buffer
	if err := WriteLog(&log, 1); err != nil {
		fmt.Println(err)
		return
	}
	in := csv.NewReader(io.TeeReader(&log, &seen))
	size := 0
	for range 10 {
		row, err := in.Read()
		if err != nil {
			fmt.Println(err)
			return
		}
		size += len(strings.Join(row, ",")) + 1
	}
	fmt.Println("ten rows:", size, "bytes")
	fmt.Println("the hash:", seen.Len(), "bytes")
	// Output:
	// ten rows: 756 bytes
	// the hash: 4096 bytes
}

func Example_overwrite() {
	dir, err := os.MkdirTemp("", "ch15")
	if err != nil {
		fmt.Println(err)
		return
	}
	defer os.RemoveAll(dir)
	os.WriteFile(filepath.Join(dir, "212.pdf"), []byte("Wim's"), 0o644)
	os.Symlink(filepath.Join(dir, "212.pdf"), filepath.Join(dir, "latest.pdf"))
	papers, err := os.OpenRoot(dir)
	if err != nil {
		fmt.Println(err)
		return
	}
	defer papers.Close()
	fmt.Println(papers.WriteFile("212.pdf", []byte("not Wim's"), 0o644))
	_, err = papers.ReadFile("latest.pdf") // an absolute link that stays inside
	fmt.Println(err)
	// Output:
	// <nil>
	// openat latest.pdf: path escapes from parent
}

func Example_prefix() {
	name := "../papers-old/212.pdf" // from the phone
	full := filepath.Join("/srv/papers", name)
	fmt.Println(full, strings.HasPrefix(full, "/srv/papers"))
	// Output: /srv/papers-old/212.pdf true
}

func Example_root() {
	dir, err := os.MkdirTemp("", "ch15")
	if err != nil {
		fmt.Println(err)
		return
	}
	defer os.RemoveAll(dir)
	os.Mkdir(filepath.Join(dir, "papers"), 0o755)
	os.WriteFile(filepath.Join(dir, "secrets.env"), []byte("TOKEN=hunter2\n"), 0o600)
	os.Symlink("../secrets.env", filepath.Join(dir, "papers", "latest.pdf"))

	papers, err := os.OpenRoot(filepath.Join(dir, "papers"))
	if err != nil {
		fmt.Println(err)
		return
	}
	defer papers.Close()

	fmt.Println(papers.WriteFile("212.pdf", []byte("valid"), 0o644))
	fmt.Println(papers.WriteFile("../secrets.env", []byte("mine now"), 0o644))
	_, err = papers.ReadFile("latest.pdf") // a link to ../secrets.env
	fmt.Println(err)

	data, err := os.ReadFile(filepath.Join(dir, "papers", "latest.pdf"))
	fmt.Printf("%q %v\n", data, err)
	// Output:
	// <nil>
	// openat ../secrets.env: path escapes from parent
	// openat latest.pdf: path escapes from parent
	// "TOKEN=hunter2\n" <nil>
}

func Example_bomb() {
	var file bytes.Buffer
	zw := gzip.NewWriter(&file)
	zeros := make([]byte, 1<<20)
	for range 10 {
		zw.Write(zeros)
	}
	zw.Close()
	fmt.Println(file.Len()/1000, "KB")
	// Output: 20 KB
}
