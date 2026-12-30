//go:build broken

package fixer

import (
	"fmt"
	"log"
)

func ExampleEncode() {
	out, err := Encode(Stop{Street: "Oudegracht 12"})
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println(out)
	// Output: {"street":"Oudegracht 12"}
}
