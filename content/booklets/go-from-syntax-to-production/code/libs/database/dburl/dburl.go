// Package dburl reads the address of the database for the programs and tests of
// the book.
package dburl

import (
	"log"
	"os"
)

// Get returns DATABASE_URL. It ends the program when the variable is empty,
// because pgx would then connect to whatever Postgres it finds on this machine.
func Get() string {
	url := os.Getenv("DATABASE_URL")
	if url == "" {
		log.Fatal("set DATABASE_URL to the database of the book")
	}
	return url
}
