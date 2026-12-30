// Command bulk reads the same position reports twice, all at once and one at a
// time, and prints how much memory each way holds on to.
package main

import (
	"bytes"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"fmt"
	"io"
	"log"
	"os"
	"runtime"
	"time"
)

type report struct {
	Courier int64     `json:"courier_id"`
	At      time.Time `json:"at"`
	Lat     float64   `json:"lat"`
	Lng     float64   `json:"lng"`
}

const count = 500_000

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}

func run() error {
	f, err := os.CreateTemp("", "reports-*.json")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	defer f.Close()

	if err := write(f); err != nil {
		return err
	}
	size, err := f.Seek(0, io.SeekCurrent)
	if err != nil {
		return err
	}
	fmt.Printf("file:        %5.1f MB\n", float64(size)/1e6)

	for _, way := range []struct {
		name string
		read func(io.Reader) (int, uint64, error)
	}{{"all at once", whole}, {"one by one", stream}} {
		if _, err := f.Seek(0, io.SeekStart); err != nil {
			return err
		}
		start := time.Now()
		n, held, err := way.read(f)
		if err != nil {
			return err
		}
		fmt.Printf("%-12s %5.1f MB held, %d reports, %v\n", way.name+":", float64(held)/1e6, n,
			time.Since(start).Round(10*time.Millisecond))
	}
	return nil
}

func write(w io.Writer) error {
	enc := jsontext.NewEncoder(w)
	if err := enc.WriteToken(jsontext.BeginArray); err != nil {
		return err
	}
	at := time.Date(2027, 1, 12, 18, 40, 0, 0, time.UTC)
	for i := range count {
		rep := report{int64(200 + i%60), at.Add(time.Duration(i) * time.Millisecond), 52.0914, 5.1217}
		if err := json.MarshalEncode(enc, rep); err != nil {
			return err
		}
	}
	return enc.WriteToken(jsontext.EndArray)
}

func whole(r io.Reader) (int, uint64, error) {
	var body bytes.Buffer
	if _, err := body.ReadFrom(r); err != nil {
		return 0, 0, err
	}
	var all []report
	if err := json.Unmarshal(body.Bytes(), &all); err != nil {
		return 0, 0, err
	}
	held := heap()
	runtime.KeepAlive(&body)
	return len(all), held, nil
}

func stream(r io.Reader) (n int, held uint64, err error) {
	dec := jsontext.NewDecoder(r)
	if _, err := dec.ReadToken(); err != nil {
		return 0, 0, err
	}
	for dec.PeekKind() != jsontext.KindEndArray {
		var rep report
		if err := json.UnmarshalDecode(dec, &rep); err != nil {
			return n, 0, err
		}
		if n++; n == count {
			held = heap()
		}
	}
	return n, held, nil
}

// heap returns the bytes that are still reachable.
func heap() uint64 {
	runtime.GC()
	var m runtime.MemStats
	runtime.ReadMemStats(&m)
	return m.HeapAlloc
}
