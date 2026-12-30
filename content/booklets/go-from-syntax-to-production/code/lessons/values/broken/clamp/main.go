//go:build broken

package main

import "fmt"

func clamp(v, min, max int) int {
	return min(max(v, min), max)
}

func main() {
	fmt.Println(clamp(12, 0, 10))
}
