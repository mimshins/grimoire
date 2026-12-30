package sequences

import (
	"context"
	"fmt"
	"iter"
	"time"
)

// Shift is one working day of one courier.
type Shift struct {
	ID      int
	Courier int
	Start   time.Time
	Length  time.Duration
}

func (s Shift) String() string {
	return fmt.Sprintf("%s  courier %d  %v", s.Start.Format("Jan _2 15:04"), s.Courier, s.Length)
}

// Page is one answer of the archive. Next is empty on the last page.
type Page struct {
	Shifts []Shift
	Next   string
}

// Archive reads the old shifts, newest first.
type Archive struct {
	Fetch func(ctx context.Context, cursor string) (Page, error)
}

// LoadAll returns every shift in the archive.
func (a *Archive) LoadAll(ctx context.Context) ([]Shift, error) {
	var all []Shift
	cursor := ""
	for {
		page, err := a.Fetch(ctx, cursor)
		if err != nil {
			return nil, fmt.Errorf("archive page %q: %w", cursor, err)
		}
		all = append(all, page.Shifts...)
		if page.Next == "" {
			return all, nil
		}
		cursor = page.Next
	}
}

// ShiftsAtFirst is the version that stops without a word when a page fails.
func (a *Archive) ShiftsAtFirst(ctx context.Context) iter.Seq[Shift] {
	return func(yield func(Shift) bool) {
		cursor := ""
		for {
			page, err := a.Fetch(ctx, cursor)
			if err != nil {
				return // and who finds out?
			}
			for _, s := range page.Shifts {
				if !yield(s) {
					return
				}
			}
			if page.Next == "" {
				return
			}
			cursor = page.Next
		}
	}
}

// Shifts returns the archived shifts, newest first. If a page can't be
// fetched, the last pair is a zero Shift and the error. Every loop over the
// sequence starts again at the newest shift.
func (a *Archive) Shifts(ctx context.Context) iter.Seq2[Shift, error] {
	return func(yield func(Shift, error) bool) {
		cursor := ""
		for {
			page, err := a.Fetch(ctx, cursor)
			if err != nil {
				yield(Shift{}, fmt.Errorf("archive page %q: %w", cursor, err))
				return
			}
			for _, s := range page.Shifts {
				if !yield(s, nil) {
					return
				}
			}
			if page.Next == "" {
				return
			}
			cursor = page.Next
		}
	}
}

// ShiftsThenErr is Shifts with the error kept for after the loop.
func (a *Archive) ShiftsThenErr(
	ctx context.Context,
) (iter.Seq[Shift], func() error) {
	var failed error
	shifts := func(yield func(Shift) bool) {
		failed = nil
		for s, err := range a.Shifts(ctx) {
			if err != nil {
				failed = err
				return
			}
			if !yield(s) {
				return
			}
		}
	}
	return shifts, func() error { return failed }
}

// Reader reads an archive and keeps the error, in the manner of bufio.Scanner.
type Reader struct {
	archive *Archive
	err     error
}

// Reader returns a reader that starts at the newest shift.
func (a *Archive) Reader() *Reader { return &Reader{archive: a} }

// All returns the shifts, newest first. Call Err after the loop.
func (r *Reader) All(ctx context.Context) iter.Seq[Shift] {
	return func(yield func(Shift) bool) {
		r.err = nil
		for s, err := range r.archive.Shifts(ctx) {
			if err != nil {
				r.err = err
				return
			}
			if !yield(s) {
				return
			}
		}
	}
}

// Err returns the error that ended the last loop, if there was one.
func (r *Reader) Err() error { return r.err }

// Collect gathers seq into a slice, up to the first error.
func Collect[T any](seq iter.Seq2[T, error]) ([]T, error) {
	var all []T
	for v, err := range seq {
		if err != nil {
			return nil, err
		}
		all = append(all, v)
	}
	return all, nil
}
