package failures

import (
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

// ErrNoPosition means that a courier has not reported a position yet.
var ErrNoPosition = errors.New("no position yet")

// Desk offers orders to the couriers around a kitchen.
type Desk struct {
	Dir string // holds one file per courier, with the last report
	Log *log.Logger
}

// report returns the last thing a courier's phone sent.
//
// The error matches ErrNoPosition if the phone has not sent anything.
func (d *Desk) report(courier int) (string, error) {
	data, err := os.ReadFile(filepath.Join(d.Dir, strconv.Itoa(courier)))
	if errors.Is(err, os.ErrNotExist) {
		return "", ErrNoPosition
	}
	if err != nil {
		return "", fmt.Errorf("read report: %v", err)
	}
	return strings.TrimSpace(string(data)), nil
}

func (d *Desk) locate(courier int) (Position, error) {
	report, err := d.report(courier)
	if err != nil {
		return Position{}, err
	}
	return ParsePosition(report)
}

// nearbyOrFail gives up on the whole list when one courier can't be located.
func (d *Desk) nearbyOrFail(kitchen Position, couriers []int, limit int) ([]int, error) {
	var near []int
	for _, id := range couriers {
		p, err := d.locate(id)
		if err != nil {
			return nil, fmt.Errorf("locate courier %d: %w", id, err)
		}
		if kitchen.Meters(p) <= limit {
			near = append(near, id)
		}
	}
	return near, nil
}

// Nearby returns the couriers within limit meters of the kitchen. It logs and
// leaves out a courier who can't be located.
func (d *Desk) Nearby(kitchen Position, couriers []int, limit int) []int {
	var near []int
	for _, id := range couriers {
		p, err := d.locate(id)
		if err != nil {
			d.Log.Printf("leaving out courier %d: %v", id, err)
			continue
		}
		if kitchen.Meters(p) <= limit {
			near = append(near, id)
		}
	}
	return near
}
