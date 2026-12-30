package reflection

import (
	"errors"
	"fmt"
	"reflect"
	"strconv"
	"testing"
	"time"
)

// try prints what f panics with.
func try(f func()) {
	defer func() { fmt.Println(recover()) }()
	f()
}

func Example_typeAndKind() {
	t := reflect.TypeFor[Settings]()
	for field := range t.Fields() {
		fmt.Printf("%-14s %-15s %-7s %q\n",
			field.Name, field.Type, field.Type.Kind(), field.Tag.Get("env"))
	}
	// Output:
	// Addr           netip.AddrPort  struct  "DISPATCH_ADDR"
	// OfferCouriers  int             int     "DISPATCH_OFFER_COURIERS"
	// OfferTTL       time.Duration   int64   "DISPATCH_OFFER_TTL"
	// LogLevel       slog.Level      int     "DISPATCH_LOG_LEVEL"
}

func Example_setting() {
	s := Settings{OfferCouriers: 3}

	byValue := reflect.ValueOf(s).FieldByName("OfferCouriers")
	byPointer := reflect.ValueOf(&s).Elem().FieldByName("OfferCouriers")
	fmt.Println(byValue.CanSet(), byPointer.CanSet())

	byPointer.SetInt(5)
	fmt.Println(s.OfferCouriers)

	try(func() { byValue.SetInt(5) })
	try(func() { byPointer.SetString("five") })
	try(func() { reflect.ValueOf(&s).Elem().FieldByName("OferTTL").SetInt(90) })
	// Output:
	// false true
	// 5
	// reflect: reflect.Value.SetInt using unaddressable value
	// reflect: call of reflect.Value.SetString on int Value
	// reflect: call of reflect.Value.SetInt on zero Value
}

func ExampleLoad() {
	environ := []string{"PATH=/usr/bin", "DISPATCH_OFFER_TTL=90s", "DISPATCH_LOG_LEVEL=debug"}
	s, err := Load[Settings](environ, "DISPATCH_")
	fmt.Println(s.Addr, s.OfferCouriers, s.OfferTTL, s.LogLevel, err)
	// Output: 127.0.0.1:8080 3 1m30s DEBUG <nil>
}

func ExampleLoad_typos() {
	type settings struct {
		OfferCouriers int           `env:"DISPATCH_OFFER_COURIERS" default:"3"`
		OfferTTL      time.Duration `evn:"DISPATCH_OFFER_TTL" default:"45s"`
	}
	environ := []string{"DISPATCH_OFFER_TTL=90s", "DISPATCH_OFFER_COURIERS=many"}
	_, err := Load[settings](environ, "DISPATCH_")
	fmt.Println(err)
	// Output:
	// DISPATCH_OFFER_COURIERS: strconv.ParseInt: parsing "many": invalid syntax
	// field OfferTTL: no env tag, one used twice, or not exported
	// DISPATCH_OFFER_TTL: is set, and nothing reads it
}

func TestLoadRefuses(t *testing.T) {
	if _, err := Load[struct {
		Small int8 `env:"SMALL" default:"300"`
	}](nil, "X_"); !errors.Is(err, strconv.ErrRange) {
		t.Errorf("300 in an int8: %v", err)
	}
	if _, err := Load[struct {
		hidden int `env:"HIDDEN" default:"1"`
	}](nil, "X_"); err == nil {
		t.Error("an unexported field was accepted")
	}
	if _, err := Load[struct {
		Rate float64 `env:"RATE" default:"1"`
	}](nil, "X_"); err == nil {
		t.Error("a type without a rule was accepted")
	}
}

func TestLoadReports(t *testing.T) {
	type twice struct {
		Offer time.Duration `env:"X_TTL" default:"45s"`
		Shift time.Duration `env:"X_TTL" default:"5s"`
	}
	type empty struct {
		Offer time.Duration `env:"" default:"45s"`
	}
	type noDefault struct {
		Zone string `env:"X_ZONE" defualt:"north"`
	}
	type emptyDefault struct {
		Zone string `env:"X_ZONE" default:""`
	}
	load := func(_ any, err error) string { return fmt.Sprint(err) }
	for name, c := range map[string]struct{ got, want string }{
		"tag used twice": {
			load(Load[twice]([]string{"X_TTL=90s"}, "X_")),
			"field Shift: no env tag, one used twice, or not exported",
		},
		"empty tag": {
			load(Load[empty](nil, "X_")),
			"field Offer: no env tag, one used twice, or not exported",
		},
		"no default": {
			load(Load[noDefault](nil, "X_")),
			"X_ZONE: is not set, and has no default",
		},
		"empty default": {load(Load[emptyDefault](nil, "X_")), "<nil>"},
	} {
		if c.got != c.want {
			t.Errorf("%s: got %q, want %q", name, c.got, c.want)
		}
	}
}

func TestTypeAssertDoesNotAllocate(t *testing.T) {
	ttl := 90 * time.Second
	v := reflect.ValueOf(&ttl).Elem()
	var got time.Duration
	long := testing.AllocsPerRun(100, func() { got, _ = v.Interface().(time.Duration) })
	short := testing.AllocsPerRun(100, func() { got, _ = reflect.TypeAssert[time.Duration](v) })
	if long != 1 || short != 0 || got != ttl {
		t.Errorf("Interface: %v allocations, TypeAssert: %v, value %v", long, short, got)
	}
}
