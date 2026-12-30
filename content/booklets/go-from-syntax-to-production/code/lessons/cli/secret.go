package cli

// Shy prints as "[redacted]", as long as somebody asks its String method.
type Shy string

// String implements [fmt.Stringer].
func (Shy) String() string { return "[redacted]" }

// Secret is a value that doesn't print. Reveal returns it.
type Secret struct{ value *string }

// NewSecret wraps s.
func NewSecret(s string) Secret { return Secret{&s} }

// Reveal returns the value, or "" if there is none.
func (s Secret) Reveal() string {
	if s.value == nil {
		return ""
	}
	return *s.value
}

// String implements [fmt.Stringer].
func (Secret) String() string { return "[redacted]" }

// GoString implements [fmt.GoStringer], for %#v.
func (Secret) GoString() string { return "[redacted]" }

// MarshalText implements [encoding.TextMarshaler], for JSON and slog.
func (Secret) MarshalText() ([]byte, error) { return []byte("[redacted]"), nil }
