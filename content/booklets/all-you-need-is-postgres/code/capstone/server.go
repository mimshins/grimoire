package capstone

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"delivery/api"
	"delivery/bus"
	"delivery/cache"
	"delivery/flow"
	"delivery/flow/refund"
	"delivery/limit"
	"delivery/pg"
	"delivery/queue"
	"delivery/search"
	"delivery/tenancy"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	customerCookie = "__Host-customer"
	staffCookie    = "__Host-session"
)

var (
	errRequest = errors.New("bad request")
	errTooMany = errors.New("too many attempts, try again later")

	// Postgres would take "NaN" for a price, and even call it larger than zero.
	money = regexp.MustCompile(`^\d{1,8}(\.\d{1,2})?$`)
)

// Server is everything that customers and restaurants can reach. Each pool signs
// in as the role that its work needs.
type Server struct {
	Pool    *pgxpool.Pool // takes orders
	Reader  *pgxpool.Pool // api_server, chapter 20
	Staff   *pgxpool.Pool // app, chapter 19
	Limits  *pgxpool.Pool // the limiter's own, chapter 10
	Outside refund.Outside
}

// Handler returns the endpoints behind the rate limit.
func (s *Server) Handler() http.Handler {
	pages := &cache.Cache{Pool: s.Pool, TTL: time.Minute, Beta: 1}

	mux := http.NewServeMux()
	mux.Handle("/", (&api.Server{DB: s.Reader, User: s.customer}).Handler())
	mux.Handle("GET /search", search.Handler(s.Pool))
	mux.HandleFunc("GET /restaurants/{id}/page", answer(func(r *http.Request) (any, error) {
		id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
		if err != nil {
			return nil, fmt.Errorf("%w: id must be a number", errRequest)
		}
		return pages.Get(r.Context(), pageKey(id), page(id))
	}))
	mux.HandleFunc("POST /orders", answer(s.checkout))
	mux.HandleFunc("POST /orders/{id}/lines/{line}/refund", answer(s.refund))
	mux.HandleFunc("PUT /dishes/{id}/price", answer(s.setPrice))
	mux.HandleFunc("POST /login", s.login)
	return limit.Middleware(s.Limits, 5, 20, s.client)(mux)
}

// client is who a request counts for: the customer, or else the address. A cookie
// without a session counts for the address, or a made-up one would be a way out.
func (s *Server) client(r *http.Request) string {
	if user, err := s.customer(r); err == nil {
		return fmt.Sprintf("customer:%d", user)
	}
	return "address:" + address(r)
}

func address(r *http.Request) string {
	host, _, _ := net.SplitHostPort(r.RemoteAddr)
	return host
}

func (s *Server) customer(r *http.Request) (int64, error) {
	c, err := r.Cookie(customerCookie)
	if err != nil {
		return 0, api.ErrNoUser
	}
	hash := sha256.Sum256([]byte(c.Value))
	var user int64
	err = s.Pool.QueryRow(r.Context(), `
		SELECT user_id FROM customer_sessions
		WHERE token_hash = $1 AND expires_at > now()`, hash[:]).Scan(&user)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, api.ErrNoUser
	}
	return user, err
}

func pageKey(restaurant int64) string { return fmt.Sprintf("restaurant:%d", restaurant) }

func page(restaurant int64) cache.Load {
	return func(ctx context.Context, tx pgx.Tx) (page json.RawMessage, err error) {
		err = tx.QueryRow(ctx, "SELECT restaurant_page($1)", restaurant).Scan(&page)
		if err == nil && page == nil {
			err = pgx.ErrNoRows
		}
		return page, err
	}
}

type basket struct {
	RestaurantID int64   `json:"restaurant_id"`
	Dishes       []int64 `json:"dishes"`
}

// Placed is the answer to a checkout.
type Placed struct {
	OrderID int64  `json:"order_id"`
	Total   string `json:"total"`
}

// checkout takes an order that the payment provider has said yes to. The order,
// the payment, the job, and the events commit together, or not at all.
func (s *Server) checkout(r *http.Request) (any, error) {
	user, err := s.customer(r)
	if err != nil {
		return nil, err
	}
	var b basket
	if err := json.NewDecoder(http.MaxBytesReader(nil, r.Body, 1<<14)).Decode(&b); err != nil {
		return nil, fmt.Errorf("%w: expected a restaurant_id and dishes", errRequest)
	}
	if len(b.Dishes) == 0 {
		return nil, fmt.Errorf("%w: the basket is empty", errRequest)
	}
	return once(r, s.Pool, user, b,
		func(ctx context.Context, tx pgx.Tx) (Placed, error) {
			return place(ctx, tx, user, b)
		})
}

func place(ctx context.Context, tx pgx.Tx, user int64, b basket) (p Placed, err error) {
	err = tx.QueryRow(ctx, `
		WITH line AS (
			SELECT d.n, m.id, m.price
			FROM unnest($3::bigint[]) WITH ORDINALITY AS d (id, n)
			JOIN menu_items AS m ON m.id = d.id AND m.restaurant_id = $2
		), placed AS (
			INSERT INTO orders (user_id, restaurant_id, status, delivery_fee, total, placed_at)
			SELECT $1, $2, 'placed', 0, sum(price), now() FROM line
			HAVING count(*) = cardinality($3)
			RETURNING id, total
		), items AS (
			INSERT INTO order_items (order_id, line_no, menu_item_id, quantity, unit_price)
			SELECT placed.id, line.n, line.id, 1, line.price FROM placed, line
		), paid AS (
			INSERT INTO payments (order_id, kind, status, amount, created_at)
			SELECT id, 'charge', 'succeeded', total, now() FROM placed
		)
		SELECT id, total::text FROM placed`,
		user, b.RestaurantID, b.Dishes).Scan(&p.OrderID, &p.Total)
	if errors.Is(err, pgx.ErrNoRows) {
		return p, fmt.Errorf("%w: a dish is not on that menu", errRequest)
	}
	if err != nil {
		return p, fmt.Errorf("place order: %w", err)
	}
	err = queue.Enqueue(ctx, tx, "assign_courier", map[string]int64{"order_id": p.OrderID})
	if err != nil {
		return p, err
	}
	for _, topic := range []string{"order.placed", "payment.succeeded"} {
		err := bus.Publish(ctx, tx, topic, strconv.FormatInt(p.OrderID, 10), map[string]any{
			"order_id": p.OrderID, "restaurant_id": b.RestaurantID, "user_id": user,
			"total": p.Total, "status": "placed",
		})
		if err != nil {
			return p, err
		}
	}
	return p, nil
}

// refund starts chapter 12's workflow for one line of the customer's own order.
func (s *Server) refund(r *http.Request) (any, error) {
	user, err := s.customer(r)
	if err != nil {
		return nil, err
	}
	order, err1 := strconv.ParseInt(r.PathValue("id"), 10, 64)
	line, err2 := strconv.ParseInt(r.PathValue("line"), 10, 16)
	if err1 != nil || err2 != nil {
		return nil, fmt.Errorf("%w: order and line must be numbers", errRequest)
	}
	return once(r, s.Pool, user, []int64{order, line}, func(ctx context.Context, tx pgx.Tx) (string, error) {
		var open bool
		err := tx.QueryRow(ctx, `
			SELECT status IN ('placed', 'preparing') FROM orders
			WHERE id = $1 AND user_id = $2 FOR SHARE`, order, user).Scan(&open)
		if err != nil {
			return "", err
		}
		if !open {
			return "", fmt.Errorf("%w: the food has left the kitchen", errRequest)
		}
		return s.Outside.Request(ctx, tx, order, int16(line))
	})
}

// once runs do for the first request with this Idempotency-Key, and gives every
// repeat the same answer.
func once[T any](r *http.Request, pool *pgxpool.Pool, user int64, request any,
	do func(context.Context, pgx.Tx) (T, error)) (out T, err error) {
	key := r.Header.Get("Idempotency-Key")
	if key == "" {
		return out, fmt.Errorf("%w: send an Idempotency-Key", errRequest)
	}
	ctx := r.Context()
	err = pg.InTx(ctx, pool, pgx.TxOptions{}, func(tx pgx.Tx) (err error) {
		out, err = flow.Once(ctx, tx, fmt.Sprintf("customer-%d/%s", user, key), request,
			func() (T, error) { return do(ctx, tx) })
		return err
	})
	return out, err
}

func (s *Server) login(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 4096)
	ctx, email := r.Context(), r.FormValue("email")
	pair := fmt.Sprintf("login:%s:%s", address(r), strings.ToLower(email))
	if err := s.mayTry(ctx, pair, "login:"+address(r)); err != nil {
		fail(w, r, err)
		return
	}
	token, err := tenancy.Login(ctx, s.Staff, email, r.FormValue("password"))
	if err != nil {
		fail(w, r, err)
		return
	}
	if _, err := s.Limits.Exec(ctx, "DELETE FROM rate_windows WHERE key = $1", pair); err != nil {
		slog.WarnContext(ctx, "forget failed logins", "error", err)
	}
	http.SetCookie(w, &http.Cookie{
		Name: staffCookie, Value: token, Path: "/",
		Secure: true, HttpOnly: true, SameSite: http.SameSiteStrictMode,
	})
}

// mayTry counts an attempt to sign in, for the email at this address and for the
// address alone. When the limiter is broken, the answer is no (chapter 10).
func (s *Server) mayTry(ctx context.Context, pair, address string) error {
	for _, l := range []struct {
		key   string
		limit int
	}{{pair, 10}, {address, 100}} {
		ok, err := limit.AllowInWindow(ctx, s.Limits, l.key, l.limit, 15*time.Minute)
		if err != nil {
			return err
		}
		if !ok {
			return errTooMany
		}
	}
	return nil
}

// setPrice changes one dish of the restaurant that is signed in. The policy hides
// every other restaurant's dishes, so there is no check for that here.
func (s *Server) setPrice(r *http.Request) (any, error) {
	c, err := r.Cookie(staffCookie)
	if err != nil {
		return nil, tenancy.ErrNoSession
	}
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	price := r.FormValue("price")
	if err != nil || !money.MatchString(price) || strings.Trim(price, "0.") == "" {
		return nil, fmt.Errorf("%w: send the number of a dish and a price like 8.00", errRequest)
	}
	ctx := r.Context()
	var dish json.RawMessage
	err = tenancy.InSession(ctx, s.Staff, c.Value, func(tx pgx.Tx) error {
		var restaurant int64
		err := tx.QueryRow(ctx, `
			SELECT set_config('app.actor', 'restaurant:' || r.id, true) IS NOT NULL, r.id
			FROM (SELECT current_setting('app.restaurant_id')::bigint AS id) AS r`).Scan(nil, &restaurant)
		if err != nil {
			return fmt.Errorf("set actor: %w", err)
		}
		err = tx.QueryRow(ctx, `
			UPDATE menu_items SET price = $2::text::numeric WHERE id = $1
			RETURNING json_build_object('id', id, 'name', name, 'price', price)`,
			id, price).Scan(&dish)
		if err != nil {
			return fmt.Errorf("set price: %w", err)
		}
		return cache.Invalidate(ctx, tx, pageKey(restaurant))
	})
	return dish, err
}

func answer(do func(*http.Request) (any, error)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		out, err := do(r)
		if err != nil {
			fail(w, r, err)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		if err := json.NewEncoder(w).Encode(out); err != nil {
			slog.WarnContext(r.Context(), "write response", "error", err)
		}
	}
}

func fail(w http.ResponseWriter, r *http.Request, err error) {
	if r.Context().Err() != nil {
		return // the client has hung up
	}
	status, message := http.StatusInternalServerError, "something went wrong"
	switch {
	case errors.Is(err, errRequest):
		status, message = http.StatusBadRequest, err.Error()
	case errors.Is(err, errTooMany):
		status, message = http.StatusTooManyRequests, err.Error()
	case errors.Is(err, api.ErrNoUser), errors.Is(err, tenancy.ErrNoSession), errors.Is(err, tenancy.ErrBadLogin):
		status, message = http.StatusUnauthorized, err.Error()
	case errors.Is(err, pgx.ErrNoRows):
		status, message = http.StatusNotFound, "not found"
	case errors.Is(err, flow.ErrKeyReused):
		status, message = http.StatusConflict, err.Error()
	default:
		slog.ErrorContext(r.Context(), "request failed", "route", r.Pattern, "error", err)
	}
	http.Error(w, message, status)
}
