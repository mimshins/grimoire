//go:build broken

package broken

import (
	"bytes"
	"io"
)

type upper struct{ r io.Reader }

func (u upper) Read(p []byte) (int, error) {
	data, err := io.ReadAll(u.r)
	if err != nil {
		return 0, err
	}
	if len(data) == 0 {
		return 0, io.EOF
	}
	return copy(p, bytes.ToUpper(data)), nil
}
