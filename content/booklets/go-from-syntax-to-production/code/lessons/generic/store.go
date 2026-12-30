package generic

import "context"

// Filter narrows a list. It is part of the store that Ines sent back.
type Filter map[string]any

// Store is the interface that Ines sent back. Nothing uses it.
type Store[T any] interface {
	Get(ctx context.Context, id ID[T]) (T, error)
	List(ctx context.Context, filter Filter) ([]T, error)
	Save(ctx context.Context, value T) error
	Delete(ctx context.Context, id ID[T]) error
}
