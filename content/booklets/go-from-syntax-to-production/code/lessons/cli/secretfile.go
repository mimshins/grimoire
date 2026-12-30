package cli

import (
	"fmt"
	"os"
	"strings"
)

// SecretText returns the setting name. If name_FILE is set, the value is the
// content of that file, without the line break that editors put at the end.
// It is an error to set both.
func SecretText(getenv func(string) string, name string) (string, error) {
	value, path := getenv(name), getenv(name+"_FILE")
	if path == "" {
		return value, nil
	}
	if value != "" {
		return "", fmt.Errorf("%s and %s_FILE are both set", name, name)
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return "", fmt.Errorf("%s_FILE: %w", name, err)
	}
	return strings.TrimRight(string(data), "\r\n"), nil
}
