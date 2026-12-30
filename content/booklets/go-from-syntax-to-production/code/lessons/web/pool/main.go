// Command pool counts how many connections a client opens for the same work,
// depending on what it does with response bodies and how many it may keep.
package main

import (
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httptest"
	"runtime"
	"strconv"
	"sync"
	"sync/atomic"
)

func main() {
	var opened atomic.Int64
	server := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		size, _ := strconv.Atoi(r.URL.Query().Get("size"))
		w.Write(make([]byte, size))
	}))
	server.Config.ConnState = func(_ net.Conn, state http.ConnState) {
		if state == http.StateNew {
			opened.Add(1)
		}
	}
	server.Start()

	newTransport := func(idlePerHost int) *http.Transport {
		t := http.DefaultTransport.(*http.Transport).Clone()
		t.MaxIdleConnsPerHost = idlePerHost
		return t
	}

	fmt.Println("100 requests, one after the other")
	bodies := []struct {
		name string
		size int
		use  func(io.ReadCloser)
	}{
		{"1 KB, read and closed", 1 << 10, func(b io.ReadCloser) { io.Copy(io.Discard, b); b.Close() }},
		{"1 KB, closed unread", 1 << 10, func(b io.ReadCloser) { b.Close() }},
		{"1 MB, closed unread", 1 << 20, func(b io.ReadCloser) { b.Close() }},
		{"1 KB, never closed", 1 << 10, func(io.ReadCloser) {}},
	}
	for _, body := range bodies {
		transport := newTransport(0)
		client := &http.Client{Transport: transport}
		opened.Store(0)
		before := runtime.NumGoroutine()
		for range 100 {
			resp, err := client.Get(server.URL + "?size=" + strconv.Itoa(body.size))
			if err != nil {
				log.Fatal(err)
			}
			body.use(resp.Body)
		}
		fmt.Printf("  %-24s %3d connections  %3d goroutines more\n",
			body.name, opened.Load(), runtime.NumGoroutine()-before)
		transport.CloseIdleConnections()
	}

	fmt.Println("50 rounds of 20 requests at once")
	for _, idle := range []int{0, 20} {
		transport := newTransport(idle)
		client := &http.Client{Transport: transport}
		opened.Store(0)
		for range 50 {
			var wg sync.WaitGroup
			for range 20 {
				wg.Go(func() {
					resp, err := client.Get(server.URL + "?size=1024")
					if err != nil {
						log.Fatal(err)
					}
					defer resp.Body.Close()
					io.Copy(io.Discard, resp.Body)
				})
			}
			wg.Wait()
		}
		fmt.Printf("  MaxIdleConnsPerHost %-4d %3d connections\n", idle, opened.Load())
		transport.CloseIdleConnections()
	}
}
