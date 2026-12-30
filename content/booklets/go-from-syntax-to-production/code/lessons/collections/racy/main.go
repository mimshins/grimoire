//go:build broken

// Command racy writes to one map from two goroutines.
package main

func main() {
	tips := map[string]int{}
	go func() {
		for {
			tips["Wim"]++
		}
	}()
	for {
		tips["Aya"]++
	}
}
