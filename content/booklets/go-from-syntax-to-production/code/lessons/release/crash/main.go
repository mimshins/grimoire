// Command crash panics when it gets no argument, to show which paths a program
// carries with it.
package main

import (
	"fmt"
	"os"
)

func main() {
	fmt.Println("order", os.Args[1])
}
