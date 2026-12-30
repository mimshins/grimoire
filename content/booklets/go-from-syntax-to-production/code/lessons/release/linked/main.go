// Command linked shows which variables the linker can set with -X.
package main

import (
	"cmp"
	"fmt"
	"os"
)

const product = "dispatchctl"

var (
	channel string
	server  = "http://127.0.0.1:8080"
	builder = cmp.Or(os.Getenv("BUILDER"), "somebody")
)

func main() {
	fmt.Printf("product %q\nchannel %q\nserver  %q\nbuilder %q\n",
		product, channel, server, builder)
}
