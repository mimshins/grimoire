package dispatch

import (
	"cmp"
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"slices"
	"time"

	"example.com/money"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Open connects to Postgres with at most maxConns connections. Timestamps come
// back in UTC.
func Open(ctx context.Context, url string, maxConns int32) (*pgxpool.Pool, error) {
	config, err := pgxpool.ParseConfig(url)
	if err != nil {
		return nil, fmt.Errorf("parse database URL: %w", err)
	}
	config.MaxConns = maxConns
	config.AfterConnect = func(_ context.Context, c *pgx.Conn) error {
		c.TypeMap().RegisterType(&pgtype.Type{
			Name: "timestamptz", OID: pgtype.TimestamptzOID,
			Codec: &pgtype.TimestamptzCodec{ScanLocation: time.UTC},
		})
		return nil
	}
	db, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		return nil, fmt.Errorf("open database: %w", err)
	}
	return db, nil
}

// Rules are the numbers the business can change.
type Rules struct {
	OfferCouriers int
	OfferTTL      time.Duration
}

// Store keeps everything Dispatch knows.
type Store struct {
	db    *pgxpool.Pool
	now   func() time.Time
	rules Rules
}

// NewStore returns a Store on a migrated database.
func NewStore(db *pgxpool.Pool, now func() time.Time, rules Rules) *Store {
	return &Store{db: db, now: now, rules: rules}
}

// Ping reports whether the database answers.
func (s *Store) Ping(ctx context.Context) error { return s.db.Ping(ctx) }

func isViolation(err error, code string) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == code
}

const (
	uniqueViolation     = "23505"
	foreignKeyViolation = "23503"
)

// Shifts.

const shiftColumns = `s.id, s.courier_id, c.name, c.zone, s.started_at, s.ended_at`

func scanShift(row pgx.CollectableRow) (Shift, error) {
	var s Shift
	var ended *time.Time
	err := row.Scan(&s.ID, &s.CourierID, &s.Courier, &s.Zone, &s.StartedAt, &ended)
	if ended != nil {
		s.EndedAt = *ended
	}
	return s, err
}

func (s *Store) queryShift(ctx context.Context, sql string, args ...any) (Shift, error) {
	rows, err := s.db.Query(ctx, sql, args...)
	if err != nil {
		return Shift{}, err
	}
	return pgx.CollectExactlyOneRow(rows, scanShift)
}

// StartShift puts a courier on duty.
func (s *Store) StartShift(ctx context.Context, courierID int64) (Shift, error) {
	shift, err := s.queryShift(ctx, `
		WITH s AS (
			INSERT INTO shifts (courier_id, started_at) VALUES ($1, $2) RETURNING *
		)
		SELECT `+shiftColumns+` FROM s JOIN couriers c ON c.id = s.courier_id`,
		courierID, s.now())
	switch {
	case isViolation(err, uniqueViolation):
		return Shift{}, ErrOnDuty
	case isViolation(err, foreignKeyViolation):
		return Shift{}, ErrUnknownCourier
	case err != nil:
		return Shift{}, fmt.Errorf("start shift: %w", err)
	}
	return shift, nil
}

// EndShift takes a courier off duty.
func (s *Store) EndShift(ctx context.Context, shiftID int64) (Shift, error) {
	shift, err := s.queryShift(ctx, `
		WITH s AS (
			UPDATE shifts SET ended_at = $2 WHERE id = $1 AND ended_at IS NULL RETURNING *
		)
		SELECT `+shiftColumns+` FROM s JOIN couriers c ON c.id = s.courier_id`,
		shiftID, s.now())
	if errors.Is(err, pgx.ErrNoRows) {
		return Shift{}, fmt.Errorf("open shift %d: %w", shiftID, ErrNotFound)
	}
	if err != nil {
		return Shift{}, fmt.Errorf("end shift: %w", err)
	}
	return shift, nil
}

// OnDuty lists the open shifts.
func (s *Store) OnDuty(ctx context.Context) ([]Shift, error) {
	rows, err := s.db.Query(ctx, `
		SELECT `+shiftColumns+`
		FROM shifts s JOIN couriers c ON c.id = s.courier_id
		WHERE s.ended_at IS NULL
		ORDER BY s.courier_id`)
	if err != nil {
		return nil, fmt.Errorf("list shifts: %w", err)
	}
	return pgx.CollectRows(rows, scanShift)
}

// Orders. The same columns and the same scan serve offers, tracking and
// delivery.

const orderColumns = `id, restaurant_id, restaurant,
	pickup_lat, pickup_lng, dropoff_lat, dropoff_lng,
	food_minor, tip_minor, currency, status, coalesce(courier_id, 0),
	ready_at, assigned_at, delivered_at, tracking_token`

func scanOrder(row pgx.CollectableRow) (Order, error) {
	var o Order
	var food, tip int64
	var currency money.Currency
	var assigned, delivered *time.Time
	err := row.Scan(&o.ID, &o.RestaurantID, &o.Restaurant,
		&o.Pickup.Lat, &o.Pickup.Lng, &o.Dropoff.Lat, &o.Dropoff.Lng,
		&food, &tip, &currency, &o.Status, &o.CourierID,
		&o.ReadyAt, &assigned, &delivered, &o.TrackingToken)
	o.Food, o.Tip = money.New(food, currency), money.New(tip, currency)
	if assigned != nil {
		o.AssignedAt = *assigned
	}
	if delivered != nil {
		o.DeliveredAt = *delivered
	}
	return o, err
}

type querier interface {
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
}

func queryOrder(ctx context.Context, db querier, sql string, args ...any) (Order, error) {
	rows, err := db.Query(ctx, sql, args...)
	if err != nil {
		return Order{}, err
	}
	order, err := pgx.CollectExactlyOneRow(rows, scanOrder)
	if errors.Is(err, pgx.ErrNoRows) {
		return Order{}, fmt.Errorf("order: %w", ErrNotFound)
	}
	return order, err
}

// AddOrder records an order that is ready to be picked up and gives it a
// tracking token.
func (s *Store) AddOrder(ctx context.Context, o Order) (Order, error) {
	if o.ID <= 0 || o.Restaurant == "" || !o.Pickup.valid() || !o.Dropoff.valid() ||
		o.Food.Sign() < 0 || o.Tip.Sign() < 0 || o.Food.Currency() != o.Tip.Currency() {
		return Order{}, fmt.Errorf("%w: order %d", ErrInvalid, o.ID)
	}
	if _, err := money.ParseCurrency(o.Food.Currency().Code()); err != nil {
		return Order{}, fmt.Errorf("%w: order %d: %w", ErrInvalid, o.ID, err)
	}
	order, err := queryOrder(ctx, s.db, `
		INSERT INTO orders (id, restaurant_id, restaurant,
			pickup_lat, pickup_lng, dropoff_lat, dropoff_lng,
			food_minor, tip_minor, currency, status, ready_at, tracking_token)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'ready', $11, $12)
		RETURNING `+orderColumns,
		o.ID, o.RestaurantID, o.Restaurant,
		o.Pickup.Lat, o.Pickup.Lng, o.Dropoff.Lat, o.Dropoff.Lng,
		o.Food.Minor(), o.Tip.Minor(), o.Food.Currency(), s.now(), rand.Text())
	if isViolation(err, uniqueViolation) {
		return Order{}, ErrExists
	}
	if err != nil {
		return Order{}, fmt.Errorf("add order: %w", err)
	}
	return order, nil
}

// Order returns one order.
func (s *Store) Order(ctx context.Context, id int64) (Order, error) {
	return queryOrder(ctx, s.db, "SELECT "+orderColumns+" FROM orders WHERE id = $1", id)
}

// OrderByToken returns the order a tracking link points at.
func (s *Store) OrderByToken(ctx context.Context, token string) (Order, error) {
	return queryOrder(ctx, s.db,
		"SELECT "+orderColumns+" FROM orders WHERE tracking_token = $1", token)
}

// Offers.

// maxPositionAge is how old a position may be and still say where a courier is.
const maxPositionAge = 10 * time.Minute

// candidates returns the nearest free couriers on duty who have not had an
// offer for this order, as offers not yet saved.
func (s *Store) candidates(ctx context.Context, order Order) ([]Offer, error) {
	rows, err := s.db.Query(ctx, `
		SELECT s.courier_id, p.lat, p.lng
		FROM shifts s
		CROSS JOIN LATERAL (
			SELECT lat, lng FROM positions
			WHERE courier_id = s.courier_id AND at >= $1
			ORDER BY id DESC LIMIT 1
		) p
		WHERE s.ended_at IS NULL
		  AND NOT EXISTS (SELECT 1 FROM orders o
		      WHERE o.courier_id = s.courier_id AND o.status = 'assigned')
		  AND NOT EXISTS (SELECT 1 FROM offers f
		      WHERE f.courier_id = s.courier_id AND f.order_id = $2)`,
		s.now().Add(-maxPositionAge), order.ID)
	if err != nil {
		return nil, fmt.Errorf("find couriers: %w", err)
	}
	expires := s.now().Add(s.rules.OfferTTL)
	offers, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (Offer, error) {
		offer := Offer{OrderID: order.ID, ExpiresAt: expires}
		var at Point
		err := row.Scan(&offer.CourierID, &at.Lat, &at.Lng)
		offer.Meters = meters(at, order.Pickup)
		return offer, err
	})
	if err != nil {
		return nil, fmt.Errorf("find couriers: %w", err)
	}
	return nearest(offers, s.rules.OfferCouriers), nil
}

// nearest keeps the n offers with the shortest way to the restaurant.
func nearest(offers []Offer, n int) []Offer {
	slices.SortFunc(offers, func(a, b Offer) int {
		return cmp.Or(cmp.Compare(a.Meters, b.Meters), cmp.Compare(a.CourierID, b.CourierID))
	})
	return offers[:min(n, len(offers))]
}

// SendOffers offers a ready order to the nearest couriers. With dryRun it only
// says who would get an offer.
func (s *Store) SendOffers(ctx context.Context, orderID int64, dryRun bool) ([]Offer, error) {
	order, err := s.Order(ctx, orderID)
	if err != nil {
		return nil, err
	}
	if order.Status != Ready {
		return nil, ErrNotReady
	}
	offers, err := s.candidates(ctx, order)
	if err != nil || dryRun || len(offers) == 0 {
		return offers, err
	}
	err = pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		return s.saveOffers(ctx, tx, orderID, offers)
	})
	if err != nil {
		return nil, fmt.Errorf("send offers for order %d: %w", orderID, err)
	}
	return offers, nil
}

func (s *Store) saveOffers(ctx context.Context, tx pgx.Tx, orderID int64, offers []Offer) error {
	// The row lock makes a second sender wait, and then see our offers.
	order, err := queryOrder(ctx, tx,
		"SELECT "+orderColumns+" FROM orders WHERE id = $1 FOR UPDATE", orderID)
	if err != nil {
		return err
	}
	if order.Status != Ready {
		return ErrNotReady
	}
	var open bool
	err = tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM offers
		WHERE order_id = $1 AND status = 'open' AND expires_at > $2)`,
		orderID, s.now()).Scan(&open)
	if err != nil {
		return err
	}
	if open {
		return ErrAlreadyOffered
	}
	for i := range offers {
		o := &offers[i]
		err := tx.QueryRow(ctx, `
			INSERT INTO offers (order_id, courier_id, meters, status, created_at, expires_at)
			VALUES ($1, $2, $3, 'open', $4, $5) RETURNING id`,
			o.OrderID, o.CourierID, o.Meters, s.now(), o.ExpiresAt).Scan(&o.ID)
		if err != nil {
			return err
		}
	}
	return nil
}

// OpenOffers lists the offers a courier can still accept.
func (s *Store) OpenOffers(ctx context.Context, courierID int64) ([]Offer, error) {
	rows, err := s.db.Query(ctx, `
		SELECT id, order_id, courier_id, meters, expires_at FROM offers
		WHERE courier_id = $1 AND status = 'open' AND expires_at > $2
		ORDER BY id`, courierID, s.now())
	if err != nil {
		return nil, fmt.Errorf("list offers: %w", err)
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (Offer, error) {
		var o Offer
		err := row.Scan(&o.ID, &o.OrderID, &o.CourierID, &o.Meters, &o.ExpiresAt)
		return o, err
	})
}

// Accept gives the order of an offer to its courier. Of all couriers who accept
// the same order, exactly one succeeds.
func (s *Store) Accept(ctx context.Context, offerID, courierID int64) (Order, error) {
	var order Order
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		var orderID int64
		err := tx.QueryRow(ctx, "SELECT order_id FROM offers WHERE id = $1 AND courier_id = $2",
			offerID, courierID).Scan(&orderID)
		if errors.Is(err, pgx.ErrNoRows) {
			return fmt.Errorf("offer %d: %w", offerID, ErrNotFound)
		}
		if err != nil {
			return err
		}
		// Everyone who wants this order queues on its row. Locking it before
		// touching any offer keeps two acceptances from deadlocking.
		current, err := queryOrder(ctx, tx,
			"SELECT "+orderColumns+" FROM orders WHERE id = $1 FOR UPDATE", orderID)
		if err != nil {
			return err
		}
		if current.Status != Ready {
			return ErrTaken
		}
		tag, err := tx.Exec(ctx, `UPDATE offers SET status = 'accepted'
			WHERE id = $1 AND status = 'open' AND expires_at > $2`, offerID, s.now())
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			return ErrExpired
		}
		order, err = queryOrder(ctx, tx, `UPDATE orders
			SET status = 'assigned', courier_id = $2, assigned_at = $3
			WHERE id = $1 RETURNING `+orderColumns, orderID, courierID, s.now())
		if isViolation(err, uniqueViolation) {
			return ErrBusy
		}
		if err != nil {
			return err
		}
		_, err = tx.Exec(ctx,
			"UPDATE offers SET status = 'closed' WHERE order_id = $1 AND status = 'open'", orderID)
		return err
	})
	if err != nil {
		return Order{}, fmt.Errorf("accept offer %d: %w", offerID, err)
	}
	return order, nil
}

// expireOffers takes the order row before its offers, as Accept does: two
// transactions that lock in one order cannot deadlock. An order that someone is
// working on is skipped, and the next round finds it.
const expireOffers = `
	WITH idle AS (
		SELECT o.id FROM orders o
		WHERE EXISTS (SELECT 1 FROM offers f
			WHERE f.order_id = o.id AND f.status = 'open' AND f.expires_at <= $1)
		FOR UPDATE SKIP LOCKED
	)
	UPDATE offers SET status = 'expired' FROM idle
	WHERE offers.order_id = idle.id AND offers.status = 'open' AND offers.expires_at <= $1`

// ExpireOffers closes the offers nobody answered in time.
func (s *Store) ExpireOffers(ctx context.Context) (int64, error) {
	tag, err := s.db.Exec(ctx, expireOffers, s.now())
	if err != nil {
		return 0, fmt.Errorf("expire offers: %w", err)
	}
	return tag.RowsAffected(), nil
}

// Unoffered returns the ready orders without an open offer, oldest first.
func (s *Store) Unoffered(ctx context.Context) ([]int64, error) {
	rows, err := s.db.Query(ctx, `
		SELECT id FROM orders o
		WHERE status = 'ready' AND NOT EXISTS (SELECT 1 FROM offers f
			WHERE f.order_id = o.id AND f.status = 'open' AND f.expires_at > $1)
		ORDER BY ready_at, id
		LIMIT 100`, s.now())
	if err != nil {
		return nil, fmt.Errorf("list unoffered orders: %w", err)
	}
	return pgx.CollectRows(rows, pgx.RowTo[int64])
}

// Deliver marks an assigned order as delivered.
func (s *Store) Deliver(ctx context.Context, orderID, courierID int64) (Order, error) {
	var order Order
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		var err error
		order, err = queryOrder(ctx, tx, `UPDATE orders
			SET status = 'delivered', delivered_at = $3
			WHERE id = $1 AND courier_id = $2 AND status = 'assigned'
			RETURNING `+orderColumns, orderID, courierID, s.now())
		if errors.Is(err, ErrNotFound) {
			return ErrNotAssigned
		}
		if err != nil {
			return err
		}
		_, err = tx.Exec(ctx,
			"INSERT INTO delivery_legs (order_id, courier_id, meters) VALUES ($1, $2, $3)",
			orderID, courierID, meters(order.Pickup, order.Dropoff))
		return err
	})
	if err != nil {
		return Order{}, fmt.Errorf("deliver order %d: %w", orderID, err)
	}
	return order, nil
}

// Positions and tracking.

// AddPosition records where a courier on duty is.
func (s *Store) AddPosition(ctx context.Context, courierID int64, at Point) error {
	if !at.valid() {
		return fmt.Errorf("%w: position", ErrInvalid)
	}
	tag, err := s.db.Exec(ctx, `
		INSERT INTO positions (courier_id, lat, lng, at)
		SELECT $1, $2, $3, $4
		WHERE EXISTS (SELECT 1 FROM shifts WHERE courier_id = $1 AND ended_at IS NULL)`,
		courierID, at.Lat, at.Lng, s.now())
	if err != nil {
		return fmt.Errorf("add position: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrOffDuty
	}
	return nil
}

// track returns what a customer may see of an order's courier after position
// afterID: only positions recorded while the courier carried this order.
func (s *Store) track(ctx context.Context, token string, afterID int64) (trackUpdate, error) {
	order, err := s.OrderByToken(ctx, token)
	if err != nil || order.Status == Ready {
		return trackUpdate{}, err
	}
	var until *time.Time
	if order.Status == Delivered {
		until = &order.DeliveredAt
	}
	rows, err := s.db.Query(ctx, `
		SELECT id, at, lat, lng FROM positions
		WHERE courier_id = $1 AND id > $2 AND at >= $3 AND ($4::timestamptz IS NULL OR at <= $4)
		ORDER BY id LIMIT 100`,
		order.CourierID, afterID, order.AssignedAt, until)
	if err != nil {
		return trackUpdate{}, fmt.Errorf("track order %d: %w", order.ID, err)
	}
	positions, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (Position, error) {
		var p Position
		err := row.Scan(&p.ID, &p.At, &p.Lat, &p.Lng)
		return p, err
	})
	if err != nil {
		return trackUpdate{}, fmt.Errorf("track order %d: %w", order.ID, err)
	}
	return trackUpdate{Positions: positions, Delivered: order.Status == Delivered}, nil
}

// Payouts.

// A courier earns a base fee for each delivery and a rate for each kilometer.
const (
	baseFeeMinor  = 350
	perKmFeeMinor = 60
)

type leg struct {
	orderID, courierID int64
	meters             int
	tip                money.Amount
}

type payoutLine struct {
	orderID, courierID int64
	fee, tip           money.Amount
}

// payLines turns the legs of a week, sorted by order, into one line per leg.
// Couriers who shared an order share its tip by the distance each covered.
func payLines(legs []leg) ([]payoutLine, error) {
	lines := make([]payoutLine, 0, len(legs))
	for start := 0; start < len(legs); {
		end := start + 1
		for end < len(legs) && legs[end].orderID == legs[start].orderID {
			end++
		}
		order := legs[start:end]
		ratios := make([]int64, len(order))
		for i, l := range order {
			ratios[i] = int64(max(l.meters, 1))
		}
		tips, err := order[0].tip.Allocate(ratios...)
		if err != nil {
			return nil, fmt.Errorf("tip of order %d: %w", order[0].orderID, err)
		}
		for i, l := range order {
			fee, err := legFee(l.meters, l.tip.Currency())
			if err != nil {
				return nil, fmt.Errorf("fee of order %d: %w", l.orderID, err)
			}
			lines = append(lines, payoutLine{l.orderID, l.courierID, fee, tips[i]})
		}
		start = end
	}
	return lines, nil
}

func legFee(distance int, currency money.Currency) (money.Amount, error) {
	ride, err := money.New(perKmFeeMinor, currency).MulRate(int64(distance), 1000, money.HalfEven)
	if err != nil {
		return money.Amount{}, err
	}
	return money.New(baseFeeMinor, currency).Add(ride)
}

// totals adds up lines per courier, in courier order.
func totals(lines []payoutLine) ([]Payout, error) {
	byCourier := map[int64]*Payout{}
	for _, line := range lines {
		p := byCourier[line.courierID]
		if p == nil {
			p = &Payout{CourierID: line.courierID}
			byCourier[line.courierID] = p
		}
		p.Deliveries++
		var errFees, errTips, errTotal error
		p.Fees, errFees = p.Fees.Add(line.fee)
		p.Tips, errTips = p.Tips.Add(line.tip)
		p.Total, errTotal = p.Fees.Add(p.Tips)
		if err := errors.Join(errFees, errTips, errTotal); err != nil {
			return nil, fmt.Errorf("payout of courier %d: %w", line.courierID, err)
		}
	}
	payouts := make([]Payout, 0, len(byCourier))
	for _, p := range byCourier {
		payouts = append(payouts, *p)
	}
	slices.SortFunc(payouts, func(a, b Payout) int { return cmp.Compare(a.CourierID, b.CourierID) })
	return payouts, nil
}

// RunPayouts pays a week that has ended. Running it again pays nobody twice.
// With dryRun it computes the amounts and writes nothing, ended week or not.
func (s *Store) RunPayouts(ctx context.Context, week Week, dryRun bool) (PayoutRun, error) {
	if !dryRun && s.now().Before(week.End()) {
		return PayoutRun{}, ErrWeekOpen
	}
	rows, err := s.db.Query(ctx, `
		SELECT l.order_id, l.courier_id, l.meters, o.tip_minor, o.currency
		FROM delivery_legs l JOIN orders o ON o.id = l.order_id
		WHERE o.status = 'delivered' AND o.delivered_at >= $1 AND o.delivered_at < $2
		ORDER BY l.order_id, l.courier_id`, week.Start(), week.End())
	if err != nil {
		return PayoutRun{}, fmt.Errorf("read week %s: %w", week, err)
	}
	legs, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (leg, error) {
		var l leg
		var tip int64
		var currency money.Currency
		err := row.Scan(&l.orderID, &l.courierID, &l.meters, &tip, &currency)
		l.tip = money.New(tip, currency)
		return l, err
	})
	if err != nil {
		return PayoutRun{}, fmt.Errorf("read week %s: %w", week, err)
	}
	lines, err := payLines(legs)
	if err != nil {
		return PayoutRun{}, err
	}
	payouts, err := totals(lines)
	if err != nil {
		return PayoutRun{}, err
	}
	run := PayoutRun{Week: week.String(), DryRun: dryRun, Payouts: payouts}
	if dryRun {
		return run, nil
	}
	err = pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		var err error
		run.Created, err = s.savePayouts(ctx, tx, week, payouts, lines)
		return err
	})
	if err != nil {
		return PayoutRun{}, fmt.Errorf("save week %s: %w", week, err)
	}
	run.Payouts, err = s.Payouts(ctx, week)
	return run, err
}

func (s *Store) savePayouts(
	ctx context.Context, tx pgx.Tx, week Week, payouts []Payout, lines []payoutLine,
) (int, error) {
	created := map[int64]bool{}
	for _, p := range payouts {
		tag, err := tx.Exec(ctx, `
			INSERT INTO payouts
				(courier_id, week, deliveries, fees_minor, tips_minor, currency, created_at)
			VALUES ($1, $2, $3, $4, $5, $6, $7)
			ON CONFLICT (courier_id, week) DO NOTHING`,
			p.CourierID, week.Start(), p.Deliveries,
			p.Fees.Minor(), p.Tips.Minor(), p.Total.Currency(), s.now())
		if err != nil {
			return 0, err
		}
		if tag.RowsAffected() == 1 {
			created[p.CourierID] = true
		}
	}
	var fresh [][]any
	for _, l := range lines {
		if created[l.courierID] {
			fresh = append(fresh,
				[]any{l.courierID, week.Start(), l.orderID, l.fee.Minor(), l.tip.Minor()})
		}
	}
	_, err := tx.CopyFrom(ctx, pgx.Identifier{"payout_lines"},
		[]string{"courier_id", "week", "order_id", "fee_minor", "tip_minor"},
		pgx.CopyFromRows(fresh))
	return len(created), err
}

// Payouts returns what was paid for a week.
func (s *Store) Payouts(ctx context.Context, week Week) ([]Payout, error) {
	rows, err := s.db.Query(ctx, `
		SELECT courier_id, deliveries, fees_minor, tips_minor, currency
		FROM payouts WHERE week = $1 ORDER BY courier_id`, week.Start())
	if err != nil {
		return nil, fmt.Errorf("list payouts of %s: %w", week, err)
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (Payout, error) {
		var p Payout
		var fees, tips int64
		var currency money.Currency
		if err := row.Scan(&p.CourierID, &p.Deliveries, &fees, &tips, &currency); err != nil {
			return Payout{}, err
		}
		p.Fees, p.Tips = money.New(fees, currency), money.New(tips, currency)
		var err error
		p.Total, err = p.Fees.Add(p.Tips)
		return p, err
	})
}
