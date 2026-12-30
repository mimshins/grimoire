// Command zone prints when Wim's shift starts, on his clock.
package main

import (
	"fmt"
	"os"
	"time"
)

func main() {
	city, err := time.LoadLocation("Europe/Berlin")
	if err != nil {
		fmt.Fprintln(os.Stderr, "zone:", err)
		os.Exit(1)
	}
	shift := time.Date(2027, time.January, 17, 16, 0, 0, 0, time.UTC)
	fmt.Println(shift.In(city).Format("Monday 15:04"))
}
