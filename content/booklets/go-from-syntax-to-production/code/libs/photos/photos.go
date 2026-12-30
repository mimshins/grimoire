// Package photos shrinks the photos that couriers take at the door, in three
// ways. It belongs to chapter 10.
package photos

import (
	"context"
	"fmt"
	"slices"
	"sync"

	"golang.org/x/sync/errgroup"
)

// Photo is what a courier photographed at the end of an order.
type Photo struct {
	Order int
	Image []byte
}

// Steps are the three things that happen to a photo.
type Steps struct {
	Load   func(ctx context.Context, order int) (Photo, error)
	Shrink func(ctx context.Context, p Photo) (Photo, error)
	Save   func(ctx context.Context, small ...Photo) error // must not keep small
}

// OneLimit works on four photos at a time.
func OneLimit(ctx context.Context, orders []int, s Steps) error {
	g, ctx := errgroup.WithContext(ctx)
	g.SetLimit(4)
	for _, order := range orders {
		g.Go(func() error {
			photo, err := s.Load(ctx, order)
			if err != nil {
				return fmt.Errorf("loading %d: %w", order, err)
			}
			small, err := s.Shrink(ctx, photo)
			if err != nil {
				return fmt.Errorf("shrinking %d: %w", order, err)
			}
			return s.Save(ctx, small)
		})
	}
	return g.Wait()
}

// TwoLimits works on 16 photos at a time, and shrinks at most four of them.
func TwoLimits(ctx context.Context, orders []int, s Steps) error {
	g, ctx := errgroup.WithContext(ctx)
	g.SetLimit(16)
	cores := make(chan struct{}, 4)
	for _, order := range orders {
		g.Go(func() error {
			photo, err := s.Load(ctx, order)
			if err != nil {
				return fmt.Errorf("loading %d: %w", order, err)
			}
			cores <- struct{}{}
			small, err := s.Shrink(ctx, photo)
			<-cores
			if err != nil {
				return fmt.Errorf("shrinking %d: %w", order, err)
			}
			return s.Save(ctx, small)
		})
	}
	return g.Wait()
}

// stage starts n workers that turn every value from in into one for the channel
// it returns. That channel is closed when all of them have ended.
func stage[In, Out any](
	ctx context.Context, g *errgroup.Group, n int,
	in <-chan In, work func(context.Context, In) (Out, error),
) <-chan Out {
	out := make(chan Out)
	var workers sync.WaitGroup
	workers.Add(n)
	for range n {
		g.Go(func() error {
			defer workers.Done()
			for v := range in {
				result, err := work(ctx, v)
				if err != nil {
					return err
				}
				select {
				case out <- result:
				case <-ctx.Done():
					return ctx.Err()
				}
			}
			return nil
		})
	}
	g.Go(func() error {
		workers.Wait()
		close(out)
		return nil
	})
	return out
}

// Pipeline loads 16 photos at a time, shrinks four, and saves them in batches
// of 20.
func Pipeline(ctx context.Context, orders []int, s Steps) error {
	g, ctx := errgroup.WithContext(ctx)
	todo := make(chan int)
	g.Go(func() error {
		defer close(todo)
		for _, order := range orders {
			select {
			case todo <- order:
			case <-ctx.Done():
				return ctx.Err()
			}
		}
		return nil
	})
	loaded := stage(ctx, g, 16, todo, s.Load)
	small := stage(ctx, g, 4, loaded, s.Shrink)
	g.Go(func() error {
		batch := make([]Photo, 0, 20)
		for p := range small {
			batch = append(batch, p)
			if len(batch) < cap(batch) {
				continue
			}
			if err := s.Save(ctx, batch...); err != nil {
				return err
			}
			clear(batch) // let go of the images
			batch = batch[:0]
		}
		if len(batch) == 0 || ctx.Err() != nil {
			return ctx.Err()
		}
		return s.Save(ctx, batch...)
	})
	return g.Wait()
}

// OneByOne has no goroutines, for comparison.
func OneByOne(ctx context.Context, orders []int, s Steps) error {
	for order := range slices.Values(orders) {
		photo, err := s.Load(ctx, order)
		if err != nil {
			return fmt.Errorf("loading %d: %w", order, err)
		}
		small, err := s.Shrink(ctx, photo)
		if err != nil {
			return fmt.Errorf("shrinking %d: %w", order, err)
		}
		if err := s.Save(ctx, small); err != nil {
			return err
		}
	}
	return nil
}
