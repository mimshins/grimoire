// Command oldline uses a function that is newer than its go line.
package main

import (
	"fmt"
	"strings"
)

func courier(key string) string {
	_, id, _ := strings.CutLast(key, ":")
	return id
}

func main() {
	fmt.Println(courier("north:Wim:212"))
}
