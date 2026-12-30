//go:build broken

package broken

import (
	"bufio"
	"fmt"
	"os"
)

func saveNotes(name string, notes []string) error {
	f, err := os.Create(name)
	if err != nil {
		return err
	}
	defer f.Close()
	out := bufio.NewWriter(f)
	defer out.Flush()
	for _, note := range notes {
		fmt.Fprintln(out, note)
	}
	return nil
}
