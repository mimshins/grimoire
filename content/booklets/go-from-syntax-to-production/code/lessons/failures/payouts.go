package failures

import (
	"bufio"
	"errors"
	"fmt"
	"io"
	"os"
	"runtime/debug"
)

// WritePayouts writes one line per courier to a new file.
func WritePayouts(path string, lines []string) error {
	f, err := os.Create(path)
	if err != nil {
		return err
	}
	return writeAndClose(f, lines)
}

func writeAndClose(f io.WriteCloser, lines []string) (err error) {
	defer func() { err = errors.Join(err, f.Close()) }()

	w := bufio.NewWriter(f)
	for _, line := range lines {
		fmt.Fprintln(w, line) // w remembers the first error
	}
	return w.Flush()
}

// writeAndHope is the version that loses the error of Close.
func writeAndHope(f io.WriteCloser, lines []string) error {
	defer f.Close()

	w := bufio.NewWriter(f)
	for _, line := range lines {
		fmt.Fprintln(w, line)
	}
	return w.Flush()
}

// Run does one job. It returns a panic in the job as an error, with the stack.
func Run(name string, job func() error) (err error) {
	defer func() {
		if r := recover(); r != nil {
			err = fmt.Errorf("job %s: panic: %v\n%s", name, r, debug.Stack())
		}
	}()
	return job()
}
