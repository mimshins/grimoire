// Command fake-provider plays the companies around the platform: a payment
// provider and a kitchen that honor idempotency keys, and a mail service that
// does not (chapter 12). It keeps everything in memory.
package main

import (
	"bytes"
	"flag"
	"fmt"
	"io"
	"log"
	"net/http"
	"sync"
)

var (
	addr       = flag.String("addr", "127.0.0.1:8412", "where to listen")
	forget     = flag.Bool("forget-keys", false, "ignore idempotency keys")
	refuse     = flag.Bool("refuse", false, "refuse every refund")
	mu         sync.Mutex
	seen       = map[string]answer{}
	requests   = map[string]int{}
	effects    = map[string]int{}
	lastEffect int
)

type answer struct {
	body []byte
	id   string
}

func main() {
	flag.Parse()
	log.SetFlags(log.Ltime)
	http.HandleFunc("POST /{service...}", do)
	http.HandleFunc("GET /totals", totals)
	log.Fatal(http.ListenAndServe(*addr, nil))
}

func do(w http.ResponseWriter, r *http.Request) {
	body, err := io.ReadAll(io.LimitReader(r.Body, 1<<16))
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	mu.Lock()
	defer mu.Unlock()

	path, key := r.URL.Path, r.Header.Get("Idempotency-Key")
	requests[path]++
	if *refuse && path == "/refunds" {
		log.Printf("%-16s refused   key=%s", path, key)
		w.WriteHeader(http.StatusPaymentRequired)
		io.WriteString(w, "the card is closed")
		return
	}
	first, known := seen[path+key]
	if known && !*forget && path != "/mail" {
		if !bytes.Equal(first.body, body) {
			http.Error(w, "this key belongs to another request", http.StatusConflict)
			return
		}
		log.Printf("%-16s repeated  key=%s", path, key)
		io.WriteString(w, first.id)
		return
	}
	lastEffect++
	effects[path]++
	id := fmt.Sprintf("x%d", lastEffect)
	seen[path+key] = answer{body, id}
	log.Printf("%-16s done      key=%s", path, key)
	io.WriteString(w, id)
}

// totals answers with requests and effects, and starts counting again.
func totals(w http.ResponseWriter, _ *http.Request) {
	mu.Lock()
	defer mu.Unlock()
	for _, path := range []string{"/kitchen/strike", "/refunds", "/mail", "/kitchen/restore"} {
		fmt.Fprintf(w, "%d/%d ", requests[path], effects[path])
	}
	fmt.Fprintln(w)
	clear(requests)
	clear(effects)
}
