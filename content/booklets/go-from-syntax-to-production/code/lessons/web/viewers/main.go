// Command viewers opens many event streams to one server and prints what each
// of them costs the server while nothing is happening.
package main

import (
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httptest"
	"runtime"
	"sync/atomic"
	"time"
)

func memory() (bytes uint64, goroutines int) {
	runtime.GC()
	var m runtime.MemStats
	runtime.ReadMemStats(&m)
	return m.HeapInuse + m.StackInuse, runtime.NumGoroutine()
}

func main() {
	n := flag.Int("n", 5000, "number of `viewers`")
	flag.Parse()

	var watching atomic.Int64
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		fmt.Fprint(w, ": hello\n\n")
		if err := http.NewResponseController(w).Flush(); err != nil {
			log.Fatal(err)
		}
		watching.Add(1)
		ticker := time.NewTicker(time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-r.Context().Done():
				return
			case <-ticker.C:
			}
		}
	}))

	bytes, goroutines := memory()
	conns := make([]net.Conn, *n)
	for i := range conns {
		conn, err := net.Dial("tcp", server.Listener.Addr().String())
		if err != nil {
			log.Fatal(err)
		}
		if _, err := io.WriteString(conn, "GET / HTTP/1.1\r\nHost: dispatch\r\n\r\n"); err != nil {
			log.Fatal(err)
		}
		conns[i] = conn
	}
	for watching.Load() < int64(*n) {
		time.Sleep(10 * time.Millisecond)
	}
	bytesAfter, goroutinesAfter := memory()
	fmt.Printf("%d viewers: %.1f goroutines and %.1f KB each\n", *n,
		float64(goroutinesAfter-goroutines)/float64(*n),
		float64(bytesAfter-bytes)/float64(*n)/1024)
	runtime.KeepAlive(conns)
}
