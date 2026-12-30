package money

import (
	"database/sql/driver"
	"fmt"
	"strings"
)

// MarshalText writes the form of [Amount.String]. It makes an Amount a JSON
// string such as "38.50 EUR" in both encoding/json and encoding/json/v2.
func (a Amount) MarshalText() ([]byte, error) {
	if a != (Amount{}) {
		if _, err := ParseCurrency(string(a.currency)); err != nil {
			return nil, err
		}
	}
	return []byte(a.String()), nil
}

// UnmarshalText reads what [Amount.MarshalText] writes.
func (a *Amount) UnmarshalText(text []byte) error {
	s := string(text)
	if s == "0" {
		*a = Amount{}
		return nil
	}
	number, code, ok := strings.Cut(s, " ")
	if !ok {
		return fmt.Errorf("%w: %q has no currency", ErrSyntax, s)
	}
	parsed, err := Parse(number, Currency(code))
	if err != nil {
		return err
	}
	*a = parsed
	return nil
}

// Value stores the amount in a text column, in the form of [Amount.String].
func (a Amount) Value() (driver.Value, error) {
	text, err := a.MarshalText()
	return string(text), err
}

// Scan reads a text column written by [Amount.Value]. NULL is an error; scan
// into a *Amount pointer, or use sql.Null[Amount], for a nullable column.
func (a *Amount) Scan(src any) error {
	switch v := src.(type) {
	case string:
		return a.UnmarshalText([]byte(v))
	case []byte:
		return a.UnmarshalText(v)
	}
	return fmt.Errorf("%w: cannot scan %T", ErrSyntax, src)
}
