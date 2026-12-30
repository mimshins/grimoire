package cli

import (
	"encoding/json/v2"
	"errors"
	"flag"
	"fmt"
	"maps"
	"slices"
	"strings"
)

// Fill completes flags after Parse. A flag that was not typed gets its value
// from the environment, then from the settings in file, then keeps its default.
// It returns where the value of each flag came from.
func Fill(
	flags *flag.FlagSet, getenv func(string) string, file map[string]string,
) (from map[string]string, err error) {
	from = map[string]string{}
	flags.Visit(func(f *flag.Flag) { from[f.Name] = "--" + f.Name })

	var errs []error
	flags.VisitAll(func(f *flag.Flag) {
		if from[f.Name] != "" {
			return
		}
		from[f.Name] = "default"
		name := strings.ToUpper("DISPATCH_" + strings.ReplaceAll(f.Name, "-", "_"))
		value, source := getenv(name), name
		if value == "" {
			value, source = file[f.Name], "file"
		}
		if value == "" {
			return
		}
		from[f.Name] = source
		if err := f.Value.Set(value); err != nil {
			errs = append(errs,
				fmt.Errorf("%s from %s: %q: %w", f.Name, source, value, err))
		}
	})
	for _, name := range slices.Sorted(maps.Keys(file)) {
		if flags.Lookup(name) == nil {
			errs = append(errs, fmt.Errorf("file: there is no setting %q", name))
		}
	}
	return from, errors.Join(errs...)
}

// ParseFile reads a settings file, a JSON object of strings.
func ParseFile(data []byte) (map[string]string, error) {
	if len(data) == 0 {
		return nil, nil
	}
	var file map[string]string
	if err := json.Unmarshal(data, &file); err != nil {
		return nil, fmt.Errorf("settings file: %w", err)
	}
	return file, nil
}
