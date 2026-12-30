package patterns

import (
	"bufio"
	"context"
	"net"
)

// ReadLabel waits for the next label in labels, which reads from scanner. It
// closes the connection if ctx is done first.
func ReadLabel(
	ctx context.Context, scanner net.Conn, labels *bufio.Reader,
) (string, error) {
	stop := context.AfterFunc(ctx, func() { scanner.Close() })
	defer stop()
	label, err := labels.ReadString('\n')
	if err != nil && ctx.Err() != nil {
		return "", ctx.Err()
	}
	return label, err
}
