// Command ping asks the server in ../pause for a position a hundred times a
// second, and prints the slowest answer of every second.
package main

import (
	"fmt"
	"io"
	"log"
	"net/http"
	"time"
)

func main() {
	client := &http.Client{Timeout: 5 * time.Second}
	for second := range 9 {
		var slowest time.Duration
		for start := time.Now(); time.Since(start) < time.Second; {
			asked := time.Now()
			if err := ask(client); err != nil {
				log.Fatal(err)
			}
			slowest = max(slowest, time.Since(asked))
			time.Sleep(10 * time.Millisecond)
		}
		fmt.Printf("second %d: %5.1f ms\n", second+1, slowest.Seconds()*1000)
	}
}

func ask(client *http.Client) error {
	res, err := client.Get("http://localhost:8126/couriers/212")
	if err != nil {
		return fmt.Errorf("asking for a position: %w", err)
	}
	defer res.Body.Close()
	if _, err := io.Copy(io.Discard, res.Body); err != nil {
		return fmt.Errorf("reading a position: %w", err)
	}
	return nil
}
