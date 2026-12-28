// Package tenancy signs restaurant staff in and runs their queries as their
// restaurant.
package tenancy

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"fmt"
	"runtime"
	"strings"

	"golang.org/x/crypto/argon2"
)

// The second of the minimum settings in the OWASP Password Storage Cheat Sheet.
const (
	memory  = 19 * 1024 // KiB
	passes  = 2
	lanes   = 1
	saltLen = 16
	keyLen  = 32
)

const format = "$argon2id$v=%d$m=%d,t=%d,p=%d$%s"

// slots limits how many hashes run at once, because each one holds 19 MiB.
var slots = make(chan struct{}, runtime.GOMAXPROCS(0))

func derive(ctx context.Context, password string, salt []byte, passes, memory uint32, lanes uint8, length int) ([]byte, error) {
	select {
	case slots <- struct{}{}:
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	defer func() { <-slots }()
	return argon2.IDKey([]byte(password), salt, passes, memory, lanes, uint32(length)), nil
}

// HashPassword returns a string that holds the hash, its salt, and its settings.
func HashPassword(password string) string {
	salt := make([]byte, saltLen)
	rand.Read(salt) // never returns an error
	// The only error is a canceled context, and this one never is.
	key, _ := derive(context.Background(), password, salt, passes, memory, lanes, keyLen)

	b64 := base64.RawStdEncoding.EncodeToString
	return fmt.Sprintf(format, argon2.Version, memory, passes, lanes, b64(salt)+"$"+b64(key))
}

// VerifyPassword hashes the password again with the settings and the salt of the
// stored hash, and compares the results. When ctx ends, it stops waiting for its
// turn.
func VerifyPassword(ctx context.Context, password, stored string) (bool, error) {
	var version int
	var m, t uint32
	var p uint8
	var rest string
	if _, err := fmt.Sscanf(stored, format, &version, &m, &t, &p, &rest); err != nil {
		return false, fmt.Errorf("read password hash: %w", err)
	}
	if version != argon2.Version {
		return false, fmt.Errorf("argon2 version %d is not supported", version)
	}
	salt64, key64, _ := strings.Cut(rest, "$")
	salt, saltErr := base64.RawStdEncoding.DecodeString(salt64)
	want, keyErr := base64.RawStdEncoding.DecodeString(key64)
	if err := errors.Join(saltErr, keyErr); err != nil {
		return false, fmt.Errorf("read password hash: %w", err)
	}

	got, err := derive(ctx, password, salt, t, m, p, len(want))
	if err != nil {
		return false, err
	}
	return subtle.ConstantTimeCompare(got, want) == 1, nil
}
