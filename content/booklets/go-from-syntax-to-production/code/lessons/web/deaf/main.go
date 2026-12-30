// Command deaf counts the events that a server can send to a client that never
// reads, before a write deadline notices.
package main

import (
	"fmt"
	"log"
	"net"
	"net/http"
	"time"
)

const event = "id: %d\nevent: position\ndata: {\"lat\":52.0911,\"lng\":5.1216}\n\n"

func main() {
	done := make(chan struct{})
	handler := func(w http.ResponseWriter, _ *http.Request) {
		defer close(done)
		out := http.NewResponseController(w)
		size := 0
		for id := 1; ; id++ {
			if err := out.SetWriteDeadline(time.Now().Add(2 * time.Second)); err != nil {
				log.Fatal(err)
			}
			n, err := fmt.Fprintf(w, event, id)
			if err == nil {
				err = out.Flush()
			}
			if err != nil {
				fmt.Printf("%d events, %d KB\n%v\n", id-1, size>>10, err)
				return
			}
			size += n
		}
	}
	listener, err := net.Listen("tcp", "localhost:0")
	if err != nil {
		log.Fatal(err)
	}
	server := &http.Server{
		Handler:           http.HandlerFunc(handler),
		ReadHeaderTimeout: 5 * time.Second,
	}
	go func() { log.Fatal(server.Serve(listener)) }()

	conn, err := net.Dial("tcp", listener.Addr().String())
	if err != nil {
		log.Fatal(err)
	}
	defer conn.Close()
	fmt.Fprint(conn, "GET /events HTTP/1.1\r\nHost: dispatch\r\n\r\n")
	<-done
}
