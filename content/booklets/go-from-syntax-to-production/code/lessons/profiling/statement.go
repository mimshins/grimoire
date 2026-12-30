package profiling

import (
	"bufio"
	"context"
	"encoding/csv"
	"fmt"
	"io"
	"slices"
	"strconv"
	"strings"
	"time"
)

// Register knows the names of the couriers.
type Register interface {
	Name(ctx context.Context, courier int) (string, error)
	All(ctx context.Context) (map[int]string, error)
}

// Statement writes one line for each delivery of a year.
type Statement func(context.Context, io.Writer, []Delivery, Register) error

// StatementV0 is the statement as it went live.
func StatementV0(ctx context.Context, w io.Writer, year []Delivery, r Register) error {
	return askEach(ctx, w, year, r, sphereKm)
}

// StatementV1 measures distances faster.
func StatementV1(ctx context.Context, w io.Writer, year []Delivery, r Register) error {
	return askEach(ctx, w, year, r, flatKm)
}

func askEach(ctx context.Context, w io.Writer, year []Delivery, r Register,
	km func([]Point) float64) error {
	out := csv.NewWriter(w)
	names := map[int]string{}
	var seen []int
	for _, d := range year {
		if slices.Contains(seen, d.Order) {
			continue // the phone reported it twice
		}
		seen = append(seen, d.Order)
		name, ok := names[d.Courier]
		if !ok {
			var err error
			if name, err = r.Name(ctx, d.Courier); err != nil {
				return err
			}
			names[d.Courier] = name
		}
		if err := out.Write(row(d, name, km(d.Track))); err != nil {
			return fmt.Errorf("writing order %d: %w", d.Order, err)
		}
	}
	out.Flush()
	return out.Error()
}

func row(d Delivery, name string, km float64) []string {
	return []string{
		fmt.Sprint(d.Order),
		d.At.Format(time.DateTime),
		name,
		fmt.Sprintf("%.1f", km),
		fmt.Sprintf("%d.%02d", d.Cents/100, d.Cents%100),
	}
}

// StatementV2 asks for all names at once.
func StatementV2(ctx context.Context, w io.Writer, year []Delivery, r Register) error {
	names, err := r.All(ctx)
	if err != nil {
		return err
	}
	out := csv.NewWriter(w)
	var seen []int
	for _, d := range year {
		if slices.Contains(seen, d.Order) {
			continue // the phone reported it twice
		}
		seen = append(seen, d.Order)
		if err := out.Write(row(d, names[d.Courier], flatKm(d.Track))); err != nil {
			return fmt.Errorf("writing order %d: %w", d.Order, err)
		}
	}
	out.Flush()
	return out.Error()
}

// StatementV3 looks for repeated orders in a map.
func StatementV3(ctx context.Context, w io.Writer, year []Delivery, r Register) error {
	return lookUp(ctx, w, year, r, flatKm)
}

// StatementV4 calls math.Sqrt where version 3 calls math.Hypot.
func StatementV4(ctx context.Context, w io.Writer, year []Delivery, r Register) error {
	return lookUp(ctx, w, year, r, mapKm)
}

func lookUp(ctx context.Context, w io.Writer, year []Delivery, r Register,
	km func([]Point) float64) error {
	names, err := r.All(ctx)
	if err != nil {
		return err
	}
	out := csv.NewWriter(w)
	seen := make(map[int]bool, len(year))
	for _, d := range year {
		if seen[d.Order] {
			continue // the phone reported it twice
		}
		seen[d.Order] = true
		if err := out.Write(row(d, names[d.Courier], km(d.Track))); err != nil {
			return fmt.Errorf("writing order %d: %w", d.Order, err)
		}
	}
	out.Flush()
	return out.Error()
}

// StatementV5 writes each line straight into the output buffer.
func StatementV5(ctx context.Context, w io.Writer, year []Delivery, r Register) error {
	names, err := r.All(ctx)
	if err != nil {
		return err
	}
	for courier, name := range names {
		names[courier] = quote(name)
	}
	out := bufio.NewWriterSize(w, 64<<10)
	seen := make(map[int]bool, len(year))
	for _, d := range year {
		if seen[d.Order] {
			continue // the phone reported it twice
		}
		seen[d.Order] = true
		line := out.AvailableBuffer()
		line = strconv.AppendInt(line, int64(d.Order), 10)
		line = append(line, ',')
		line = d.At.AppendFormat(line, time.DateTime)
		line = append(line, ',')
		line = append(line, names[d.Courier]...)
		line = append(line, ',')
		line = strconv.AppendFloat(line, mapKm(d.Track), 'f', 1, 64)
		line = append(line, ',')
		line = appendEuros(line, d.Cents)
		line = append(line, '\n')
		if _, err := out.Write(line); err != nil {
			return fmt.Errorf("writing order %d: %w", d.Order, err)
		}
	}
	return out.Flush()
}

func appendEuros(line []byte, cents int64) []byte {
	line = strconv.AppendInt(line, cents/100, 10)
	return append(line, '.', byte('0'+cents%100/10), byte('0'+cents%10))
}

// quote returns a field as encoding/csv would write it.
func quote(field string) string {
	var b strings.Builder
	out := csv.NewWriter(&b)
	// A strings.Builder never fails.
	_ = out.Write([]string{field, ""})
	out.Flush()
	return strings.TrimSuffix(b.String(), ",\n")
}
