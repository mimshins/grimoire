package reflection

import (
	"encoding"
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"net/netip"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"time"
)

// Settings is what an operator may change without a new release.
type Settings struct {
	Addr          netip.AddrPort `env:"DISPATCH_ADDR" default:"127.0.0.1:8080"`
	OfferCouriers int            `env:"DISPATCH_OFFER_COURIERS" default:"3"`
	OfferTTL      time.Duration  `env:"DISPATCH_OFFER_TTL" default:"45s"`
	LogLevel      slog.Level     `env:"DISPATCH_LOG_LEVEL" default:"info"`
}

// Load fills a struct of type T from environ, a list like that of [os.Environ].
// Every field needs an env tag of its own, and a default tag unless its variable
// is always set. An empty variable counts as not set. A variable that starts
// with prefix and belongs to no field is an error, because it is usually a
// misspelled one.
func Load[T any](environ []string, prefix string) (T, error) {
	env := make(map[string]string, len(environ))
	for _, line := range environ {
		name, text, _ := strings.Cut(line, "=")
		env[name] = text
	}

	var settings T
	var errs []error
	known := map[string]bool{}
	for field, v := range reflect.ValueOf(&settings).Elem().Fields() {
		name := field.Tag.Get("env")
		if name == "" || known[name] || !v.CanSet() {
			errs = append(errs, fmt.Errorf(
				"field %s: no env tag, one used twice, or not exported", field.Name))
			continue
		}
		known[name] = true
		text, ok := env[name], true
		if text == "" {
			text, ok = field.Tag.Lookup("default")
		}
		if !ok {
			errs = append(errs, fmt.Errorf("%s: is not set, and has no default", name))
			continue
		}
		if err := set(v, text); err != nil {
			errs = append(errs, fmt.Errorf("%s: %w", name, err))
		}
	}
	for _, name := range slices.Sorted(maps.Keys(env)) {
		if strings.HasPrefix(name, prefix) && !known[name] {
			errs = append(errs, fmt.Errorf("%s: is set, and nothing reads it", name))
		}
	}
	return settings, errors.Join(errs...)
}

func set(v reflect.Value, text string) error {
	if u, ok := reflect.TypeAssert[encoding.TextUnmarshaler](v.Addr()); ok {
		return u.UnmarshalText([]byte(text))
	}
	if v.Type() == reflect.TypeFor[time.Duration]() {
		d, err := time.ParseDuration(text)
		v.SetInt(int64(d))
		return err
	}
	switch v.Kind() {
	case reflect.String:
		v.SetString(text)
	case reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64:
		n, err := strconv.ParseInt(text, 10, v.Type().Bits())
		if err != nil {
			return err
		}
		v.SetInt(n)
	default:
		return fmt.Errorf("no way to read a %s", v.Type())
	}
	return nil
}
