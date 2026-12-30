// Command hold behaves like a phone in a tunnel, many times over. It opens
// connections to a server, sends the first line of a request on each, and then
// nothing more. Every two seconds it says how many are still open.
//
//	go run ./web/hold -n 10000
package main

import (
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"sync/atomic"
	"time"
)

func main() {
	addr := flag.String("addr", "127.0.0.1:8080", "server to `address`")
	n := flag.Int("n", 1000, "number of `connections`")
	watch := flag.Duration("for", 10*time.Second, "how `long` to watch")
	flag.Parse()

	var open atomic.Int64
	start := time.Now()
	for i := range *n {
		conn, err := net.DialTimeout("tcp", *addr, 2*time.Second)
		if err != nil {
			log.Fatalf("connection %d: %v", i+1, err)
		}
		if _, err := io.WriteString(conn, "POST /couriers/212/positions HTTP/1.1\r\n"); err != nil {
			log.Fatalf("connection %d: %v", i+1, err)
		}
		open.Add(1)
		go func() {
			// The read returns when the server gives up on us.
			_, err := io.Copy(io.Discard, conn)
			if !errors.Is(err, net.ErrClosed) {
				open.Add(-1)
			}
		}()
	}
	opened := time.Since(start).Round(100 * time.Millisecond)
	fmt.Printf("opened %d connections in %v\n", *n, opened)
	for range time.Tick(2 * time.Second) {
		since := time.Since(start).Round(time.Second)
		fmt.Printf("%4v  %5d still open\n", since, open.Load())
		if since >= *watch {
			return
		}
	}
}
