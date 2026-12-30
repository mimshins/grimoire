package sequences

import (
	"cmp"
	"iter"
)

// Where yields the values that keep accepts. Errors pass through.
func Where[T any](
	seq iter.Seq2[T, error], keep func(T) bool,
) iter.Seq2[T, error] {
	return func(yield func(T, error) bool) {
		for v, err := range seq {
			if err == nil && !keep(v) {
				continue
			}
			if !yield(v, err) {
				return
			}
		}
	}
}

// Take yields at most n pairs, and asks seq for no more than that.
func Take[T any](seq iter.Seq2[T, error], n int) iter.Seq2[T, error] {
	return func(yield func(T, error) bool) {
		if n <= 0 {
			return
		}
		left := n
		for v, err := range seq {
			left--
			if !yield(v, err) || left == 0 {
				return
			}
		}
	}
}

// TakeGreedy has two bugs: it asks for one value too many, and it works once.
func TakeGreedy[T any](seq iter.Seq2[T, error], n int) iter.Seq2[T, error] {
	return func(yield func(T, error) bool) {
		for v, err := range seq {
			if n == 0 {
				return
			}
			n--
			if !yield(v, err) {
				return
			}
		}
	}
}

// Missing yields the values of want that have lacks. Both must be sorted in
// ascending order.
func Missing[T cmp.Ordered](want, have iter.Seq[T]) iter.Seq[T] {
	return func(yield func(T) bool) {
		next, stop := iter.Pull(have)
		defer stop()

		h, ok := next()
		for w := range want {
			for ok && h < w {
				h, ok = next()
			}
			if ok && h == w {
				continue
			}
			if !yield(w) {
				return
			}
		}
	}
}
