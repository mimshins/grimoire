//go:build broken

package main

import "fmt"

type receipt struct {
	Food int64
	Tip  *int64
}

func main() {
	fmt.Println(receipt{Food: 3850, Tip: new(500)})
}
