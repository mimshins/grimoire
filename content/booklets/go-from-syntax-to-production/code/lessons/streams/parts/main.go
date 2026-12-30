// Command parts does what ExportWhole does, and weighs the pieces on the way.
package main

import (
	"bytes"
	"encoding/csv"
	"fmt"
	"log"
	"os"
	"runtime"
	"slices"
)

func main() {
	if len(os.Args) != 2 {
		log.Fatal("usage: parts log.csv")
	}
	data, err := os.ReadFile(os.Args[1])
	if err != nil {
		log.Fatal(err)
	}
	file := heapMB()

	rows, err := csv.NewReader(bytes.NewReader(data)).ReadAll()
	if err != nil {
		log.Fatal(err)
	}
	parsed := heapMB()

	insured := slices.DeleteFunc(rows, func(row []string) bool { return row[5] == "break" })
	kept := heapMB()

	var text bytes.Buffer
	if err := csv.NewWriter(&text).WriteAll(insured); err != nil {
		log.Fatal(err)
	}
	fmt.Println("the file:        ", file, "MB")
	fmt.Println("its rows:        ", parsed-file, "MB")
	fmt.Println("without breaks:  ", kept-file, "MB")
	fmt.Println("the export:      ", text.Len()/1_000_000, "MB of text")
	fmt.Println("in a buffer of:  ", heapMB()-kept, "MB")

	runtime.KeepAlive(data)
	runtime.KeepAlive(insured)
	runtime.KeepAlive(&text)
}

// heapMB returns what is in use after a garbage collection.
func heapMB() int {
	runtime.GC()
	var m runtime.MemStats
	runtime.ReadMemStats(&m)
	return int(m.HeapAlloc / 1_000_000)
}
