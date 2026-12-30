// Command many prints lines until somebody stops it.
package main

import (
	"fmt"
	"os"
)

func main() {
	for n := 1; ; n++ {
		if _, err := fmt.Println("line", n); err != nil {
			fmt.Fprintln(os.Stderr, "many:", err)
			os.Exit(1)
		}
	}
}
