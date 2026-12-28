// Command customers orders dinner over and over, as a hundred different people,
// and prints the key and the basket of every confirmed order (chapter 22).
// When it gets no answer, it asks again with the same key.
package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"log"
	mrand "math/rand/v2"
	"net/http"
	"sync"
	"time"
)

var (
	url     = flag.String("url", "http://127.0.0.1:8022", "the platform")
	clients = flag.Int("clients", 4, "how many order at the same time")
	length  = flag.Duration("for", 20*time.Second, "how long new orders are placed")
	pause   = flag.Duration("pause", 250*time.Millisecond, "between two orders of a client")

	mu                 sync.Mutex
	confirmed, repeats int
	longest            time.Duration
)

func main() {
	flag.Parse()
	log.SetFlags(0)
	ctx, cancel := context.WithTimeout(context.Background(), *length+3*time.Minute)
	defer cancel()
	end := time.Now().Add(*length)

	var wg sync.WaitGroup
	for range *clients {
		wg.Go(func() {
			for time.Now().Before(end) && ctx.Err() == nil {
				order(ctx)
				time.Sleep(*pause)
			}
		})
	}
	wg.Wait()
	log.Printf("%d confirmed, %d requests repeated, longest wait %.1f s",
		confirmed, repeats, longest.Seconds())
}

// order asks until there is an answer.
func order(ctx context.Context) {
	user, restaurant := 1+mrand.IntN(100), 1+mrand.Int64N(2000)
	key := rand.Text()
	body, _ := json.Marshal(map[string]any{
		"restaurant_id": restaurant,
		"dishes":        []int64{(restaurant-1)*20 + 1 + mrand.Int64N(20)}, // 20 a menu, in order
	})
	start := time.Now()
	for ctx.Err() == nil {
		status := send(ctx, user, key, body)
		if status == http.StatusOK {
			mu.Lock()
			defer mu.Unlock()
			confirmed++
			longest = max(longest, time.Since(start))
			fmt.Printf("customer-%d/%s\t%s\n", user, key, body)
			return
		}
		if status >= 400 && status < 500 && status != http.StatusTooManyRequests {
			log.Printf("order refused: %d", status)
			return
		}
		mu.Lock()
		repeats++
		mu.Unlock()
		time.Sleep(200 * time.Millisecond)
	}
}

// send returns the status, or 0 when nobody answered.
func send(ctx context.Context, user int, key string, body []byte) int {
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, *url+"/orders", bytes.NewReader(body))
	if err != nil {
		log.Fatal(err)
	}
	req.Header.Set("Idempotency-Key", key)
	req.AddCookie(&http.Cookie{Name: "__Host-customer", Value: fmt.Sprintf("customer-%d", user)})
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return 0
	}
	defer res.Body.Close()
	if _, err := io.Copy(io.Discard, res.Body); err != nil {
		return 0
	}
	return res.StatusCode
}
