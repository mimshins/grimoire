// Command add-staff creates a sign-in for someone who works at a restaurant. It
// reads the password from standard input:
//
//	go run ./cmd/add-staff 1644 selma@quiet-table.example
package main

import (
	"bufio"
	"context"
	"fmt"
	"log"
	"os"
	"strconv"

	"delivery/pg"
	"delivery/tenancy"
)

const minLength = 15

func main() {
	if len(os.Args) != 3 {
		log.Fatal("usage: add-staff <restaurant id> <email>")
	}
	restaurant, err := strconv.ParseInt(os.Args[1], 10, 64)
	if err != nil {
		log.Fatal(err)
	}
	fmt.Fprint(os.Stderr, "Password: ")
	in := bufio.NewScanner(os.Stdin)
	in.Scan()
	if err := in.Err(); err != nil {
		log.Fatal(err)
	}
	if len([]rune(in.Text())) < minLength {
		log.Fatalf("the password needs at least %d characters", minLength)
	}

	ctx := context.Background()
	pool, err := pg.Open(ctx)
	if err != nil {
		log.Fatal(err)
	}
	defer pool.Close()

	_, err = pool.Exec(ctx, `
		INSERT INTO credentials (restaurant_id, email, password_hash)
		VALUES ($1, $2, $3)`, restaurant, os.Args[2], tenancy.HashPassword(in.Text()))
	if err != nil {
		log.Fatal(err)
	}
}
