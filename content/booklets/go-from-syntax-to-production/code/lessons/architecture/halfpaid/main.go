//go:build broken

// Command halfpaid pays a week, loses its database halfway, and tries again.
package main

import (
	"errors"
	"fmt"
)

// Payout is what a courier earned, in cents, and the orders it was for.
type Payout struct {
	Courier int64
	Cents   int64
	Orders  []int64
}

// Repository stores payouts.
type Repository interface {
	// AddPayout returns false if the courier has one already.
	AddPayout(courier, cents int64) (bool, error)
	AddLine(courier, order int64) error
}

// Pay stores the payouts of couriers who have none yet.
func Pay(repo Repository, week []Payout) error {
	for _, p := range week {
		added, err := repo.AddPayout(p.Courier, p.Cents)
		if err != nil {
			return err
		}
		if !added {
			continue
		}
		for _, order := range p.Orders {
			if err := repo.AddLine(p.Courier, order); err != nil {
				return err
			}
		}
	}
	return nil
}

// memory is a Repository whose connection drops after some writes.
type memory struct {
	cents map[int64]int64
	lines map[int64][]int64
	left  int
}

func (m *memory) write() error {
	if m.left == 0 {
		return errors.New("connection reset by peer")
	}
	m.left--
	return nil
}

func (m *memory) AddPayout(courier, cents int64) (bool, error) {
	if _, ok := m.cents[courier]; ok {
		return false, nil
	}
	if err := m.write(); err != nil {
		return false, err
	}
	m.cents[courier] = cents
	return true, nil
}

func (m *memory) AddLine(courier, order int64) error {
	if err := m.write(); err != nil {
		return err
	}
	m.lines[courier] = append(m.lines[courier], order)
	return nil
}

func main() {
	week := []Payout{
		{Courier: 208, Cents: 1402, Orders: []int64{1038862, 1038871, 1038890}},
		{Courier: 217, Cents: 870, Orders: []int64{1038866, 1038902}},
	}
	repo := &memory{cents: map[int64]int64{}, lines: map[int64][]int64{}, left: 2}
	fmt.Println("first run: ", Pay(repo, week))
	repo.left = 100
	fmt.Println("second run:", Pay(repo, week))
	for _, p := range week {
		fmt.Printf("courier %d: %d cents for orders %v\n",
			p.Courier, repo.cents[p.Courier], repo.lines[p.Courier])
	}
}
