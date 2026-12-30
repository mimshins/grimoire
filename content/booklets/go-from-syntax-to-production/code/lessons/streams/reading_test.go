package streams

import (
	"bufio"
	"encoding/csv"
	"errors"
	"fmt"
	"io"
	"strings"
	"testing/iotest"
)

func copyWrong(dst io.Writer, src io.Reader) error {
	buf := make([]byte, 8)
	for {
		_, err := src.Read(buf)
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
		if _, err := dst.Write(buf); err != nil {
			return err
		}
	}
}

func Example_copyWrong() {
	var out strings.Builder
	copyWrong(&out, strings.NewReader("Wim,centre,riding"))
	fmt.Println(out.String())
	// Output: Wim,centre,ridinge,ridin
}

func copyBetter(dst io.Writer, src io.Reader) error {
	buf := make([]byte, 8)
	for {
		n, err := src.Read(buf)
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
		if _, err := dst.Write(buf[:n]); err != nil {
			return err
		}
	}
}

func Example_copyBetter() {
	var out strings.Builder
	log := strings.NewReader("Wim,centre,riding")
	copyBetter(&out, iotest.DataErrReader(log))
	fmt.Println(out.String())
	// Output: Wim,centre,ridin
}

func copyRight(dst io.Writer, src io.Reader) error {
	buf := make([]byte, 8)
	for {
		n, err := src.Read(buf)
		if n > 0 {
			if _, err := dst.Write(buf[:n]); err != nil {
				return err
			}
		}
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
	}
}

func Example_copyRight() {
	for _, src := range []io.Reader{
		strings.NewReader("Wim,centre,riding"),
		iotest.DataErrReader(strings.NewReader("Wim,centre,riding")),
		iotest.OneByteReader(strings.NewReader("Wim,centre,riding")),
	} {
		copyRight(stdout{}, src)
		fmt.Println()
	}
	// Output:
	// Wim,centre,riding
	// Wim,centre,riding
	// Wim,centre,riding
}

// stdout prints through fmt, because an example captures os.Stdout late.
type stdout struct{}

func (stdout) Write(p []byte) (int, error) { return fmt.Print(string(p)) }

func Example_scanner() {
	photo := strings.Repeat("iVBORw0KGgo", 8000)
	log := strings.NewReader("18:55 Joost is late\n" +
		"19:04 Aya swaps with Noor\n" +
		"19:12 broken wheel: " + photo + "\n" +
		"19:20 Wim takes the north\n")

	notes := 0
	in := bufio.NewScanner(log)
	for in.Scan() {
		notes++
	}
	fmt.Println(notes, "notes")
	fmt.Println(in.Err())
	// Output:
	// 2 notes
	// bufio.Scanner: token too long
}

func Example_scannerBuffer() {
	photo := strings.Repeat("iVBORw0KGgo", 8000)
	log := strings.NewReader("19:12 broken wheel: " + photo + "\n19:20 Wim takes the north\n")

	in := bufio.NewScanner(log)
	in.Buffer(nil, 1<<20) // lines of almost 1 MB
	notes := 0
	for in.Scan() {
		notes++
	}
	if err := in.Err(); err != nil {
		fmt.Println("read notes:", err)
	}
	fmt.Println(notes, "notes")
	// Output: 2 notes
}

// meter counts what passes through it.
type meter struct{ writes, bytes int }

func (m *meter) Write(p []byte) (int, error) {
	m.writes++
	m.bytes += len(p)
	return len(p), nil
}

func Example_bufferedWriter() {
	var direct, buffered meter

	for id := range 10_000 {
		fmt.Fprintln(&direct, id)
	}

	out := bufio.NewWriter(&buffered)
	for id := range 10_000 {
		fmt.Fprintln(out, id)
	}
	fmt.Println(direct)
	fmt.Println(buffered)
	out.Flush()
	fmt.Println(buffered)
	// Output:
	// {10000 48890}
	// {11 45056}
	// {12 48890}
}

func Example_limitReader() {
	upload := strings.NewReader("Wim Dekker's papers are valid until 2027")
	data, err := io.ReadAll(io.LimitReader(upload, 36))
	fmt.Printf("%q %v\n", data, err)

	upload = strings.NewReader("Wim Dekker's papers are valid until 2027")
	_, err = io.ReadAll(AtMost(upload, 36))
	fmt.Println(err)
	// Output:
	// "Wim Dekker's papers are valid until " <nil>
	// too large
}

func Example_csvBOM() {
	file := "\ufeffcourier,tip\n212,500\n"
	in := csv.NewReader(strings.NewReader(file))
	head, _ := in.Read()
	fmt.Println(head[0] == "courier")
	fmt.Printf("%q\n", head[0])
	// Output:
	// false
	// "\ufeffcourier"
}

func Example_csvErrors() {
	file := "courier,name,tip\n" +
		"212,Wim Dekker,500\n" +
		"213,\"Haas, Hana\",350\n" +
		"214,Bakker, Bas,200\n"
	in := csv.NewReader(strings.NewReader(file))
	for {
		row, err := in.Read()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			fmt.Println(err)
			break
		}
		fmt.Printf("%q\n", row)
	}
	// Output:
	// ["courier" "name" "tip"]
	// ["212" "Wim Dekker" "500"]
	// ["213" "Haas, Hana" "350"]
	// record on line 4: wrong number of fields
}

func Example_reuseRecord() {
	in := csv.NewReader(strings.NewReader("212,Wim\n213,Hana\n214,Bas\n"))
	in.ReuseRecord = true
	var rows [][]string
	for {
		row, err := in.Read()
		if err != nil {
			break
		}
		rows = append(rows, row)
	}
	fmt.Println(rows)
	// Output: [[214 Bas] [214 Bas] [214 Bas]]
}

func Example_multiReader() {
	body := strings.NewReader("212,Wim Dekker\n")
	head := strings.NewReader("courier,name\n")
	all, _ := csv.NewReader(io.MultiReader(head, body)).ReadAll()
	fmt.Println(all)
	// Output: [[courier name] [212 Wim Dekker]]
}
