// Package streams holds the programs of chapter 15: reading, writing, and
// moving data that doesn't fit in memory.
package streams

import (
	"encoding/csv"
	"fmt"
	"io"
	"strconv"
	"time"
)

// header names the columns of a shift log.
var header = []string{"shift", "courier", "name", "zone", "at", "state", "order", "lat", "lng"}

const stateColumn = 5

// WriteLog writes a made-up shift log for the first days of December 2026: a
// row for every minute that each of 60 couriers was on duty, ten hours a day.
func WriteLog(w io.Writer, days int) error {
	names := []string{"Aya Aksoy", "Bas Bakker", "Hana Haas", "Joost Jansen", "Noor Novak", "Lotte Lund"}
	zones := []string{"centre", "north", "east", "south", "west"}
	states := []string{"riding", "riding", "riding", "waiting", "waiting", "break"}

	out := csv.NewWriter(w)
	if err := out.Write(header); err != nil {
		return err
	}
	first := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)
	for minute := range days * 600 {
		at := first.AddDate(0, 0, minute/600).Add(time.Duration(minute%600) * time.Minute)
		for c := range 60 {
			id, name := 200+c, names[c%len(names)]
			if id == 212 {
				name = "Wim Dekker"
			}
			err := out.Write([]string{
				strconv.Itoa(1000 + 60*(minute/600) + c), strconv.Itoa(id), name, zones[c%len(zones)],
				at.Format(time.RFC3339), states[(minute/10+c)%len(states)],
				strconv.Itoa(1_000_000 + minute*3 + c),
				fmt.Sprintf("%.5f", 52.09+float64((minute*7+c)%997)/50_000),
				fmt.Sprintf("%.5f", 5.12+float64((minute*11+c)%991)/50_000),
			})
			if err != nil {
				return err
			}
		}
	}
	out.Flush()
	return out.Error()
}
