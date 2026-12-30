// Command stuck is a server in which two goroutines wait for each other.
package main

import (
	"fmt"
	"log"
	"net/http"
	"net/http/pprof"
	"sync"
	"time"
)

type bag struct {
	mu     sync.Mutex
	orders []int
}

// move is the function from chapter 9, before its repair.
func move(order int, from, to *bag) {
	from.mu.Lock()
	defer from.mu.Unlock()
	time.Sleep(10 * time.Millisecond) // the other goroutine gets its first lock
	to.mu.Lock()
	defer to.mu.Unlock()
	to.orders = append(to.orders, order)
}

func main() {
	bags := map[string]*bag{"Wim": {}, "Aya": {}}
	go move(1047659, bags["Wim"], bags["Aya"])
	go move(1047662, bags["Aya"], bags["Wim"])

	mux := http.NewServeMux()
	mux.HandleFunc("GET /bags/{name}", func(w http.ResponseWriter, r *http.Request) {
		b, ok := bags[r.PathValue("name")]
		if !ok {
			http.NotFound(w, r)
			return
		}
		b.mu.Lock()
		defer b.mu.Unlock()
		fmt.Fprintln(w, b.orders)
	})
	mux.HandleFunc("GET /debug/pprof/", pprof.Index)
	log.Fatal(http.ListenAndServe("localhost:8127", mux))
}
