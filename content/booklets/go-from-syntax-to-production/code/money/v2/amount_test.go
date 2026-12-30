package money

import (
	jsonv1 "encoding/json"
	"encoding/json/v2"
	"errors"
	"math"
	"testing"
)

func TestParse(t *testing.T) {
	tests := []struct {
		in    string
		cur   Currency
		minor int64
		err   error
	}{
		{"38.50", EUR, 3850, nil},
		{"38.5", EUR, 3850, nil},
		{"5", EUR, 500, nil},
		{"-0.05", EUR, -5, nil},
		{"500", JPY, 500, nil},
		{"1.234", KWD, 1234, nil},
		{"-92233720368547758.08", EUR, math.MinInt64, nil},
		{"92233720368547758.08", EUR, 0, ErrOverflow},
		{"999999999999999999999", EUR, 0, ErrOverflow},
		{"1.234", EUR, 0, ErrSyntax},
		{"5.0", JPY, 0, ErrSyntax},
		{"", EUR, 0, ErrSyntax},
		{".5", EUR, 0, ErrSyntax},
		{"5.", EUR, 0, ErrSyntax},
		{"+5", EUR, 0, ErrSyntax},
		{"--5", EUR, 0, ErrSyntax},
		{"1,50", EUR, 0, ErrSyntax},
		{"5", Currency{}, 0, ErrCurrency},
	}
	for _, tt := range tests {
		got, err := Parse(tt.in, tt.cur)
		if !errors.Is(err, tt.err) || got.Minor() != tt.minor {
			t.Errorf("Parse(%q, %s) = %d, %v; want %d, %v",
				tt.in, tt.cur, got.Minor(), err, tt.minor, tt.err)
		}
	}
}

func TestString(t *testing.T) {
	for _, tt := range []struct {
		a    Amount
		want string
	}{
		{Amount{}, "0"},
		{New(0, EUR), "0.00 EUR"},
		{New(-5, EUR), "-0.05 EUR"},
		{New(7, JPY), "7 JPY"},
		{New(7, BHD), "0.007 BHD"},
		{New(math.MinInt64, EUR), "-92233720368547758.08 EUR"},
	} {
		if got := tt.a.String(); got != tt.want {
			t.Errorf("String() = %q, want %q", got, tt.want)
		}
	}
}

func TestArithmetic(t *testing.T) {
	largest, smallest, one := New(math.MaxInt64, EUR), New(math.MinInt64, EUR), New(1, EUR)
	for name, tt := range map[string]struct {
		got  func() (Amount, error)
		want Amount
		err  error
	}{
		"zero value adds":     {func() (Amount, error) { return Amount{}.Add(one) }, one, nil},
		"zero value subtract": {func() (Amount, error) { return Amount{}.Sub(one) }, New(-1, EUR), nil},
		"add overflow":        {func() (Amount, error) { return largest.Add(one) }, Amount{}, ErrOverflow},
		"add underflow":       {func() (Amount, error) { return smallest.Add(New(-1, EUR)) }, Amount{}, ErrOverflow},
		"sub overflow":        {func() (Amount, error) { return largest.Sub(New(-1, EUR)) }, Amount{}, ErrOverflow},
		"sub underflow":       {func() (Amount, error) { return smallest.Sub(one) }, Amount{}, ErrOverflow},
		"neg overflow":        {smallest.Neg, Amount{}, ErrOverflow},
		"mul":                 {func() (Amount, error) { return one.Mul(-3) }, New(-3, EUR), nil},
		"mul overflow":        {func() (Amount, error) { return largest.Mul(2) }, Amount{}, ErrOverflow},
		"mul to min":          {func() (Amount, error) { return New(math.MinInt64/2, EUR).Mul(2) }, smallest, nil},
		"mixed": {
			func() (Amount, error) { return one.Add(New(1, USD)) }, Amount{}, ErrCurrencyMismatch,
		},
		"zero euros is not the zero value": {
			func() (Amount, error) { return New(0, EUR).Add(New(1, USD)) }, Amount{}, ErrCurrencyMismatch,
		},
	} {
		got, err := tt.got()
		if got != tt.want || !errors.Is(err, tt.err) {
			t.Errorf("%s: got %v, %v; want %v, %v", name, got, err, tt.want, tt.err)
		}
	}
}

func TestMulRate(t *testing.T) {
	for _, tt := range []struct {
		minor, num, den int64
		mode            RoundingMode
		want            int64
		err             error
	}{
		{25, 1, 10, HalfEven, 2, nil},
		{35, 1, 10, HalfEven, 4, nil},
		{25, 1, 10, HalfUp, 3, nil},
		{-25, 1, 10, HalfUp, -3, nil},
		{29, 1, 10, Down, 2, nil},
		{-29, 1, 10, Down, -2, nil},
		{math.MaxInt64, 10, 10, Down, math.MaxInt64, nil},
		{math.MaxInt64, 11, 10, Down, 0, ErrOverflow},
		{1, 1, 0, Down, 0, ErrDivisor},
		{1, 1, 1, 0, 0, ErrRounding},
	} {
		got, err := New(tt.minor, EUR).MulRate(tt.num, tt.den, tt.mode)
		if got.Minor() != tt.want || !errors.Is(err, tt.err) {
			t.Errorf("%d*%d/%d mode %d = %d, %v; want %d, %v",
				tt.minor, tt.num, tt.den, tt.mode, got.Minor(), err, tt.want, tt.err)
		}
	}
}

func TestAllocateRejects(t *testing.T) {
	for _, ratios := range [][]int64{nil, {0, 0}, {1, -1}, {math.MaxInt64, 1}} {
		if _, err := New(100, EUR).Allocate(ratios...); !errors.Is(err, ErrRatios) {
			t.Errorf("Allocate(%v) error = %v, want ErrRatios", ratios, err)
		}
	}
}

func TestEncodingRoundTrip(t *testing.T) {
	for _, a := range []Amount{{}, New(-4350, EUR), New(7, JPY)} {
		for name, codec := range map[string]struct {
			marshal   func(any) ([]byte, error)
			unmarshal func([]byte, any) error
		}{
			"json v1": {jsonv1.Marshal, jsonv1.Unmarshal},
			"json v2": {
				func(v any) ([]byte, error) { return json.Marshal(v) },
				func(b []byte, v any) error { return json.Unmarshal(b, v) },
			},
		} {
			data, err := codec.marshal(a)
			if err != nil {
				t.Fatalf("%s: marshal %v: %v", name, a, err)
			}
			var back Amount
			if err := codec.unmarshal(data, &back); err != nil || back != a {
				t.Errorf("%s: %v became %s became %v, %v", name, a, data, back, err)
			}
		}
		value, err := a.Value()
		if err != nil {
			t.Fatalf("Value(%v): %v", a, err)
		}
		var back Amount
		if err := back.Scan(value); err != nil || back != a {
			t.Errorf("Scan(%v) = %v, %v; want %v", value, back, err, a)
		}
	}
}

func TestUnknownCurrencyDoesNotEncode(t *testing.T) {
	if _, err := ParseCurrency("eur"); !errors.Is(err, ErrCurrency) {
		t.Errorf("ParseCurrency error = %v, want ErrCurrency", err)
	}
	if _, err := New(1, Currency{}).MarshalText(); !errors.Is(err, ErrCurrency) {
		t.Errorf("MarshalText error = %v, want ErrCurrency", err)
	}
	var a Amount
	if err := a.Scan(nil); !errors.Is(err, ErrSyntax) {
		t.Errorf("Scan(nil) error = %v, want ErrSyntax", err)
	}
}

func TestCurrencyText(t *testing.T) {
	type price struct{ In Currency }
	data, err := json.Marshal(price{KWD})
	if err != nil || string(data) != `{"In":"KWD"}` {
		t.Fatalf("marshal = %s, %v", data, err)
	}
	var back price
	if err := json.Unmarshal(data, &back); err != nil || back.In != KWD {
		t.Fatalf("unmarshal = %v, %v", back.In, err)
	}
}
