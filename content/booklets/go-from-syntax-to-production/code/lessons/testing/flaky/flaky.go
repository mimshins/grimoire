// Package flaky pages two people at once.
package flaky

import "sync"

// PageAll calls page for everyone at the same time and returns the names in
// the order in which the pages went out.
func PageAll(names []string, page func(name string)) []string {
	var (
		mu   sync.Mutex
		done []string
		wg   sync.WaitGroup
	)
	for _, name := range names {
		wg.Go(func() {
			page(name)
			mu.Lock()
			defer mu.Unlock()
			done = append(done, name)
		})
	}
	wg.Wait()
	return done
}
