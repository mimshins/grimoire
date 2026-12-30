package reflection

import (
	"errors"
	"fmt"
	"reflect"
	"strconv"
	"strings"
	"testing"
	"time"
)

var environ = []string{"PATH=/usr/bin", "DISPATCH_OFFER_TTL=90s", "DISPATCH_LOG_LEVEL=debug"}

// byHand does what Load does, for one type.
func byHand(environ []string) (Settings, error) {
	env := make(map[string]string, len(environ))
	for _, line := range environ {
		name, text, _ := strings.Cut(line, "=")
		env[name] = text
	}
	var errs []error
	read := func(name, fallback string, parse func(string) error) {
		text := env[name]
		if text == "" {
			text = fallback
		}
		if err := parse(text); err != nil {
			errs = append(errs, fmt.Errorf("%s: %w", name, err))
		}
		delete(env, name)
	}
	var s Settings
	read("DISPATCH_ADDR", "127.0.0.1:8080", func(t string) error { return s.Addr.UnmarshalText([]byte(t)) })
	read("DISPATCH_OFFER_COURIERS", "3", func(t string) (err error) { s.OfferCouriers, err = strconv.Atoi(t); return })
	read("DISPATCH_OFFER_TTL", "45s", func(t string) (err error) { s.OfferTTL, err = time.ParseDuration(t); return })
	read("DISPATCH_LOG_LEVEL", "info", func(t string) error { return s.LogLevel.UnmarshalText([]byte(t)) })
	for name := range env {
		if strings.HasPrefix(name, "DISPATCH_") {
			errs = append(errs, fmt.Errorf("%s: is set, and nothing reads it", name))
		}
	}
	return s, errors.Join(errs...)
}

func BenchmarkLoad(b *testing.B) {
	b.Run("by hand", func(b *testing.B) {
		b.ReportAllocs()
		for b.Loop() {
			if _, err := byHand(environ); err != nil {
				b.Fatal(err)
			}
		}
	})
	b.Run("reflection", func(b *testing.B) {
		b.ReportAllocs()
		for b.Loop() {
			if _, err := Load[Settings](environ, "DISPATCH_"); err != nil {
				b.Fatal(err)
			}
		}
	})
}

func BenchmarkReadField(b *testing.B) {
	s := &Settings{OfferCouriers: 3}
	v := reflect.ValueOf(s).Elem()
	total := 0
	b.Run("s.OfferCouriers", func(b *testing.B) {
		for b.Loop() {
			total += s.OfferCouriers
		}
	})
	b.Run("Field(1)", func(b *testing.B) {
		for b.Loop() {
			total += int(v.Field(1).Int())
		}
	})
	b.Run("FieldByName", func(b *testing.B) {
		for b.Loop() {
			total += int(v.FieldByName("OfferCouriers").Int())
		}
	})
	if total == 0 {
		b.Fatal("read nothing")
	}
}
