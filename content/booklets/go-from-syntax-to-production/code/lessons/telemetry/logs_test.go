package telemetry

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"os"
	"time"
)

// noTime leaves the time out, so that the output is the same every day.
func noTime(groups []string, a slog.Attr) slog.Attr {
	if a.Key == slog.TimeKey && len(groups) == 0 {
		return slog.Attr{}
	}
	return a
}

func jsonTo(w io.Writer) *slog.JSONHandler {
	return slog.NewJSONHandler(w, &slog.HandlerOptions{ReplaceAttr: noTime})
}

func Example_handlers() {
	options := &slog.HandlerOptions{ReplaceAttr: noTime}
	for _, handler := range []slog.Handler{
		slog.NewTextHandler(os.Stdout, options),
		slog.NewJSONHandler(os.Stdout, options),
	} {
		logger := slog.New(handler)
		logger.Info("offer accepted", "order_id", 1039412, "waited", 3*time.Second)
	}
	// Output:
	// level=INFO msg="offer accepted" order_id=1039412 waited=3s
	// {"level":"INFO","msg":"offer accepted","order_id":1039412,"waited":3000000000}
}

func Example_level() {
	level := new(slog.LevelVar) // Info
	logger := slog.New(slog.NewTextHandler(os.Stdout,
		&slog.HandlerOptions{Level: level, ReplaceAttr: noTime}))

	logger.Debug("nobody sees this")
	level.Set(slog.LevelDebug)
	logger.Debug("candidates", "count", 41)
	// Output:
	// level=DEBUG msg=candidates count=41
}

func Example_group() {
	logger := slog.New(jsonTo(os.Stdout)).With("program", "dispatchd")
	logger.Info("offers sent",
		slog.Group("order", "id", 1039412, "restaurant", "Green Fork"),
		"count", 3)
	// Output:
	// {"level":"INFO","msg":"offers sent","program":"dispatchd","order":{"id":1039412,"restaurant":"Green Fork"},"count":3}
}

func Example_missingKey() {
	args := []any{"order_id", 1039412, "Aya"} // vet reports it in a direct call
	slog.New(jsonTo(os.Stdout)).Info("offer accepted", args...)
	// Output:
	// {"level":"INFO","msg":"offer accepted","order_id":1039412,"!BADKEY":"Aya"}
}

func Example_joinedError() {
	err := errors.Join(
		errors.New("order 1039412: no courier nearby"),
		errors.New("order 1039415: tip: invalid amount"))
	slog.New(jsonTo(os.Stdout)).Error("tick", "error", err)
	slog.New(slog.NewTextHandler(os.Stdout,
		&slog.HandlerOptions{ReplaceAttr: noTime})).Error("tick", "error", err)
	// Output:
	// {"level":"ERROR","msg":"tick","error":"order 1039412: no courier nearby\norder 1039415: tip: invalid amount"}
	// level=ERROR msg=tick error="order 1039412: no courier nearby\norder 1039415: tip: invalid amount"
}

func Example_requestID() {
	logger := slog.New(WithRequestID(jsonTo(os.Stdout)))
	ctx := ContextWithRequestID(context.Background(), "7KQ2")

	logger.InfoContext(ctx, "offer accepted", "order_id", 1039412)
	logger.Info("offer accepted", "order_id", 1039412)
	// Output:
	// {"level":"INFO","msg":"offer accepted","order_id":1039412,"request_id":"7KQ2"}
	// {"level":"INFO","msg":"offer accepted","order_id":1039412}
}

func Example_secret() {
	logger := slog.New(jsonTo(os.Stdout))
	token := Token("MB4T7WQ2XJ5N6ZKC3RHVD5YAEL")
	logger.Info("page opened", "token", token)

	type delivery struct {
		OrderID int
		Token   Token
	}
	logger.Info("page opened", "delivery", delivery{1039412, token})
	// Output:
	// {"level":"INFO","msg":"page opened","token":"[hidden]"}
	// {"level":"INFO","msg":"page opened","delivery":{"OrderID":1039412,"Token":"MB4T7WQ2XJ5N6ZKC3RHVD5YAEL"}}
}

func Example_multiHandler() {
	everything := slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{ReplaceAttr: noTime})
	onlyErrors := slog.NewJSONHandler(os.Stdout,
		&slog.HandlerOptions{Level: slog.LevelError, ReplaceAttr: noTime})
	logger := slog.New(slog.NewMultiHandler(everything, onlyErrors))

	logger.Info("offers sent", "count", 3)
	logger.Error("tick", "error", errors.New("no connection"))
	// Output:
	// level=INFO msg="offers sent" count=3
	// level=ERROR msg=tick error="no connection"
	// {"level":"ERROR","msg":"tick","error":"no connection"}
}
