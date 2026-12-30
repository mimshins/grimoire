// Command crash shows that recover protects one goroutine only.
package main

import (
	"fmt"
	"time"

	"example.com/lessons/failures"
)

func main() {
	err := failures.Run("export", func() error {
		var hours []int
		go func() { fmt.Println(hours[0]) }()
		time.Sleep(time.Second)
		return nil
	})
	fmt.Println("never printed:", err)
}
