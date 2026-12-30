package iface

import (
	"fmt"
	"time"
)

func ExampleOption() {
	opts := []Option{WithTries(1), WithTimeout(10 * time.Second)}
	fmt.Println(opts, opts[0] == WithTries(1))
	// Output: [tries=1 timeout=10s] true
}
