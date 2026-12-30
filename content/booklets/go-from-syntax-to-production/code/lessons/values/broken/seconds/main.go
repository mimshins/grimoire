//go:build broken

package main

import "time"

func main() {
	seconds := 30
	time.Sleep(seconds * time.Second)
}
