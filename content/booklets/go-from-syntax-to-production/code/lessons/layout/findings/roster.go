//go:build broken

// Package findings keeps a duty list in a file. It has five mistakes in it.
package findings

import (
	"bufio"
	"fmt"
	"net/http"
	"os"
	"strings"
	"time"
)

// Load reads one courier per line, written as "Wim;212".
func Load(path string) ([]string, error) {
	text, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var names []string
	for line := range strings.Lines(string(text)) {
		strings.TrimSpace(line)
		if !strings.Contains(line, ";") {
			return nil, fmt.Errorf("line %q has no courier id", line)
		}
		names = append(names, line)
	}
	return names, nil
}

// Save writes one courier per line.
func Save(path string, names []string) error {
	f, err := os.Create(path)
	if err != nil {
		return err
	}
	defer f.Close()
	w := bufio.NewWriter(f)
	for _, name := range names {
		fmt.Fprintln(w, name)
	}
	w.Flush()
	return nil
}

// Add puts one more courier on the list.
func Add(path, name string) error {
	names, err := Load(path)
	names = append(names, name)
	err = Save(path, names)
	return err
}

// WaitUntilUp asks a server every half second until it answers.
func WaitUntilUp(url string) {
	for {
		resp, err := http.Get(url)
		if err == nil && resp.StatusCode == http.StatusOK {
			return
		}
		time.Sleep(500)
	}
}
