// Command terminal asks twice whether stdin and stdout are terminals.
package main

import (
	"fmt"
	"os"

	"golang.org/x/term"
)

func main() {
	for _, f := range []*os.File{os.Stdin, os.Stdout} {
		info, err := f.Stat()
		device := err == nil && info.Mode()&os.ModeCharDevice != 0
		fmt.Fprintf(os.Stderr, "%-12s character device %-5t  terminal %t\n",
			f.Name(), device, term.IsTerminal(int(f.Fd())))
	}
}
