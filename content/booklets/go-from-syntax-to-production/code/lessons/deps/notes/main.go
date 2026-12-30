// Command notes prints a delivery note the way a courier sees it.
package main

import (
	"fmt"
	"os"
	"strings"

	"github.com/microcosm-cc/bluemonday"
)

// Clean removes the markup from a delivery note.
func Clean(note string) string {
	return bluemonday.StrictPolicy().Sanitize(note)
}

func main() {
	fmt.Println(Clean(strings.Join(os.Args[1:], " ")))
}
