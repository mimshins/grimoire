// Command pins finds a six-digit PIN from its hash, as somebody would who has a
// copy of the table. The fast hash gives it up. For Argon2id it measures a few
// guesses and works out the rest. It belongs to chapter 25.
package main

import (
	"crypto/rand"
	"crypto/sha256"
	"fmt"
	"time"

	"golang.org/x/crypto/argon2"
)

const pin = "482915" // Wim's, from seed-access.sql

func main() {
	salt := make([]byte, 16)
	_, _ = rand.Read(salt) // never fails

	stolen := sha256.Sum256(append(salt, pin...))
	start := time.Now()
	for guess := range 1_000_000 {
		try := fmt.Appendf(nil, "%s%06d", salt, guess)
		if sha256.Sum256(try) == stolen {
			fmt.Printf("SHA-256:  %06d, after %v\n", guess, time.Since(start).Round(time.Millisecond))
			break
		}
	}

	const tries = 100
	start = time.Now()
	for guess := range tries {
		argon2.IDKey(fmt.Appendf(nil, "%06d", guess), salt, 2, 19*1024, 1, 32)
	}
	each := time.Since(start) / tries
	fmt.Printf("Argon2id: %v a guess, %v for all of them\n",
		each.Round(100*time.Microsecond), (each * 1_000_000).Round(time.Minute))
}
