//go:build broken

// Package leftover has a goroutine leak for goleak to find. It belongs to
// chapter 10.
package leftover

func first(couriers []string, ask func(string) bool) string {
	accepted := make(chan string)
	for _, name := range couriers {
		go func() {
			if ask(name) {
				accepted <- name
			}
		}()
	}
	return <-accepted
}
