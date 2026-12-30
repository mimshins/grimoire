// Command twocpus prints two results that depend on the processor.
package main

import (
	"fmt"
	"runtime"
)

func bonus(accepted, offered int) int {
	return int(float64(accepted) / float64(offered) * 2000)
}

// The directive stops the compiler from working out the answer in advance.
//
//go:noinline
func left(rate, hours, paid float64) float64 { return rate*hours - paid }

func main() {
	fmt.Println(runtime.GOARCH)
	fmt.Println(bonus(34, 40), bonus(0, 0))
	fmt.Println(left(0.1, 10, 1))
}
