package channels

// Position is where a courier was, in seconds after the pickup.
type Position struct{ Second int }

// Replace puts p into latest and drops an unread older position. The channel
// must have size one, and only one goroutine may call Replace on it.
func Replace(latest chan Position, p Position) {
	select {
	case <-latest:
	default:
	}
	latest <- p
}
