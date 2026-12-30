//go:build broken

// Command direction doesn't compile: it uses channels against their direction.
package main

import "fmt"

func listen(accepted <-chan string) {
	fmt.Println(<-accepted)
	accepted <- "Hamza"
	close(accepted)
}

func main() {
	accepted := make(chan string, 1)
	accepted <- "Wim"
	listen(accepted)
}
