package generic

import (
	"fmt"
	"testing"
	"time"
)

type leg struct{ meters int }

func (l *leg) Length() int { return l.meters }

type lengther interface{ Length() int }

func totalPlain(legs []*leg) (total int) {
	for _, l := range legs {
		total += l.Length()
	}
	return total
}

func totalInterface(legs []lengther) (total int) {
	for _, l := range legs {
		total += l.Length()
	}
	return total
}

func totalGeneric[T lengther](legs []T) (total int) {
	for _, l := range legs {
		total += l.Length()
	}
	return total
}

func sumPlain(numbers []int) (total int) {
	for _, n := range numbers {
		total += n
	}
	return total
}

func BenchmarkCall(b *testing.B) {
	var plain []*leg
	var boxed []lengther
	var numbers []int
	for i := range 1000 {
		l := &leg{i}
		plain, boxed, numbers = append(plain, l), append(boxed, l), append(numbers, i)
	}
	b.Run("method/plain", func(b *testing.B) {
		for b.Loop() {
			totalPlain(plain)
		}
	})
	b.Run("method/interface", func(b *testing.B) {
		for b.Loop() {
			totalInterface(boxed)
		}
	})
	b.Run("method/generic", func(b *testing.B) {
		for b.Loop() {
			totalGeneric(plain)
		}
	})
	b.Run("operator/plain", func(b *testing.B) {
		for b.Loop() {
			sumPlain(numbers)
		}
	})
	b.Run("operator/generic", func(b *testing.B) {
		for b.Loop() {
			Sum(numbers)
		}
	})
}

// BenchmarkIndex adds one offer and closes one, while n offers are open.
func BenchmarkIndex(b *testing.B) {
	for _, n := range []int{100, 10_000, 1_000_000} {
		b.Run(fmt.Sprint(n), func(b *testing.B) {
			open := NewIndexFunc[time.Time, OrderID](time.Time.Compare)
			now := at(18, 40, 0)
			for i := range n {
				open.Add(now.Add(time.Duration(i)*time.Second), OrderID(i))
			}
			for b.Loop() {
				open.Add(now.Add(time.Duration(n)*time.Second), 1)
				open.TakeUpTo(now)
				now = now.Add(time.Second)
			}
		})
	}
}
