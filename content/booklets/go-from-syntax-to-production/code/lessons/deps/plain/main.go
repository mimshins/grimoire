// Command notes prints a delivery note the way a courier sees it, or, with the
// first argument "page", as part of an HTML page.
package main

import (
	"fmt"
	"html/template"
	"io"
	"log"
	"os"
	"strings"
)

// Clean trims a delivery note. Whoever puts it into a page escapes it there.
func Clean(note string) string {
	return strings.TrimSpace(note)
}

func writePage(w io.Writer, note string) error {
	page := template.Must(template.New("note").Parse("<p>{{.}}</p>\n"))
	return page.Execute(w, Clean(note))
}

func main() {
	args := os.Args[1:]
	if len(args) > 0 && args[0] == "page" {
		if err := writePage(os.Stdout, strings.Join(args[1:], " ")); err != nil {
			log.Fatal(err)
		}
		return
	}
	fmt.Println(Clean(strings.Join(args, " ")))
}
