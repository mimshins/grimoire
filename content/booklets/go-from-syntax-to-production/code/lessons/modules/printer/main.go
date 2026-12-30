// Command printer checks the addresses of the kitchen printers.
package main

import (
	"fmt"
	"log"
	"net/url"
)

var printers = []string{
	"http://bakery-12:9100/tickets",
	"http://quiet-table:1644:9100/tickets",
}

func main() {
	log.SetFlags(0)
	for _, address := range printers {
		u, err := url.Parse(address)
		if err != nil {
			log.Fatal(err)
		}
		fmt.Println("ok:", u.Host)
	}
}
