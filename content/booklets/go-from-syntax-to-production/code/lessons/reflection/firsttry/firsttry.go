// Package firsttry is the settings loader that believed its tags.
package firsttry

import (
	"fmt"
	"reflect"
	"strconv"
	"time"
)

// Settings is what an operator may change without a new release.
type Settings struct {
	Addr          string        `env:"DISPATCH_ADDR" default:"127.0.0.1:8080"`
	OfferCouriers int           `env:"DISPATCH_OFFER_COURIERS" default:"3"`
	OfferTTL      time.Duration `evn:"DISPATCH_OFFER_TTL" default:"45s"`
}

// Load fills the struct that settings points to.
func Load(settings any, getenv func(string) string) error {
	v := reflect.ValueOf(settings).Elem()
	for i := range v.NumField() {
		field := v.Type().Field(i)
		text := getenv(field.Tag.Get("env"))
		if text == "" {
			text = field.Tag.Get("default")
		}
		if err := set(v.Field(i), text); err != nil {
			return fmt.Errorf("%s: %w", field.Name, err)
		}
	}
	return nil
}

func set(v reflect.Value, text string) error {
	switch v.Interface().(type) {
	case string:
		v.SetString(text)
	case int:
		n, err := strconv.Atoi(text)
		if err != nil {
			return err
		}
		v.SetInt(int64(n))
	case time.Duration:
		d, err := time.ParseDuration(text)
		if err != nil {
			return err
		}
		v.SetInt(int64(d))
	default:
		return fmt.Errorf("no way to read a %s", v.Type())
	}
	return nil
}
