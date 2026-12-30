//go:build integration

package times

import (
	"fmt"
	"log"
	"time"
)

func Example() {
	ctx, conn := connect()
	defer conn.Close(ctx)

	sent := time.Date(2027, 1, 12, 18, 40, 0, 123456789, time.UTC)
	var got time.Time
	err := conn.QueryRow(ctx, "SELECT $1::timestamptz", sent).Scan(&got)
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println(sent.Format(time.RFC3339Nano))
	fmt.Println(got.UTC().Format(time.RFC3339Nano))
	fmt.Println(got.Equal(sent), got.Equal(sent.Truncate(time.Microsecond)))
	// Output:
	// 2027-01-12T18:40:00.123456789Z
	// 2027-01-12T18:40:00.123456Z
	// false true
}

func Example_zone() {
	ctx, conn := connect()
	defer conn.Close(ctx)

	amsterdam, err := time.LoadLocation("Europe/Amsterdam")
	if err != nil {
		log.Fatal(err)
	}
	sent := time.Date(2027, 1, 12, 19, 40, 0, 0, amsterdam)
	var got time.Time
	err = conn.QueryRow(ctx, "SELECT $1::timestamptz", sent).Scan(&got)
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println(got.Equal(sent), got.Location() == time.Local)
	// Output:
	// true true
}
