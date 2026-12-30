// Package config reads the settings of the Dispatch programs from the
// environment.
package config

import (
	"errors"
	"fmt"
	"log/slog"
	"net/url"
	"strconv"
	"time"
)

// DatabaseURL is a Postgres connection URL. It prints without its password.
type DatabaseURL string

// String returns the URL with the password masked and the query removed.
func (u DatabaseURL) String() string {
	parsed, err := url.Parse(string(u))
	if err != nil {
		return "[unreadable]"
	}
	parsed.RawQuery = ""
	return parsed.Redacted()
}

// Secret is a value that never prints.
type Secret string

// String implements [fmt.Stringer] without the value.
func (s Secret) String() string {
	if s == "" {
		return ""
	}
	return "[redacted]"
}

// minTokenLength is the length of a [crypto/rand.Text] result.
const minTokenLength = 26

// Config holds the settings of dispatchd and dispatch-worker.
type Config struct {
	DatabaseURL    DatabaseURL
	Addr           string
	PublicURL      string
	OfferCouriers  int
	OfferTTL       time.Duration
	Heartbeat      time.Duration
	Poll           time.Duration
	Tick           time.Duration
	RequestTimeout time.Duration
	Telemetry      string
	// StaffToken is what dispatchctl presents. dispatchd requires it.
	StaffToken Secret
	// SessionTTL is how long a courier stays signed in.
	SessionTTL time.Duration
	// ClockStart, when set, is the time the program pretends it was at
	// ClockEpoch. It lets the platform run on the day of the seed data.
	ClockStart time.Time
	ClockEpoch time.Time

	// DBMaxConns bounds the connection pool. Left alone, pgx takes one per core
	// and at least four, which follows our machine and not the database.
	// Postgres accepts 100 by default, for every copy of every program together.
	DBMaxConns int32
	// Drain is how long dispatchd keeps answering after it was told to stop,
	// while /readyz says no. A proxy has to notice within it: check every two
	// seconds and give up after two failures.
	Drain time.Duration
}

// Load reads the configuration through getenv, usually [os.Getenv]. It reports
// every invalid setting at once.
func Load(getenv func(string) string) (Config, error) {
	r := reader{getenv: getenv}
	c := Config{
		DatabaseURL:    DatabaseURL(r.text("DATABASE_URL", "")),
		Addr:           r.text("DISPATCH_ADDR", "127.0.0.1:8080"),
		OfferCouriers:  r.positiveInt("DISPATCH_OFFER_COURIERS", 3),
		DBMaxConns:     r.connections("DISPATCH_DB_MAX_CONNS", 10),
		Drain:          r.duration("DISPATCH_DRAIN", 5*time.Second),
		OfferTTL:       r.duration("DISPATCH_OFFER_TTL", 45*time.Second),
		Heartbeat:      r.duration("DISPATCH_HEARTBEAT", 15*time.Second),
		Poll:           r.duration("DISPATCH_POLL", time.Second),
		Tick:           r.duration("DISPATCH_TICK", time.Second),
		RequestTimeout: r.duration("DISPATCH_REQUEST_TIMEOUT", 5*time.Second),
		Telemetry:      r.text("DISPATCH_TELEMETRY", "stdout"),
		StaffToken:     Secret(r.text("DISPATCH_STAFF_TOKEN", "")),
		SessionTTL:     r.duration("DISPATCH_SESSION_TTL", 12*time.Hour),
		ClockStart:     r.instant("DISPATCH_CLOCK_START"),
		ClockEpoch:     r.unix("DISPATCH_CLOCK_EPOCH", time.Now()),
	}
	c.PublicURL = r.text("DISPATCH_PUBLIC_URL", "http://"+c.Addr)

	if u, err := url.Parse(string(c.DatabaseURL)); err != nil ||
		u.Scheme != "postgres" && u.Scheme != "postgresql" {
		r.fail("DATABASE_URL", "must be a postgres:// URL")
	}
	if c.Telemetry != "stdout" && c.Telemetry != "none" {
		r.fail("DISPATCH_TELEMETRY", "must be stdout or none")
	}
	if c.StaffToken != "" && len(c.StaffToken) < minTokenLength {
		r.fail("DISPATCH_STAFF_TOKEN", "must have at least 26 characters")
	}
	return c, errors.Join(r.errs...)
}

// Clock returns the program's idea of now.
func (c Config) Clock() func() time.Time {
	var offset time.Duration
	if !c.ClockStart.IsZero() {
		offset = c.ClockStart.Sub(c.ClockEpoch)
	}
	return func() time.Time { return time.Now().Add(offset).UTC() }
}

// LogValue implements [slog.LogValuer] without revealing secrets.
func (c Config) LogValue() slog.Value {
	return slog.GroupValue(
		slog.String("database_url", c.DatabaseURL.String()),
		slog.String("addr", c.Addr),
		slog.String("public_url", c.PublicURL),
		slog.Int("offer_couriers", c.OfferCouriers),
		slog.Int("db_max_conns", int(c.DBMaxConns)),
		slog.Duration("drain", c.Drain),
		slog.Duration("offer_ttl", c.OfferTTL),
		slog.Duration("heartbeat", c.Heartbeat),
		slog.Duration("poll", c.Poll),
		slog.Duration("tick", c.Tick),
		slog.Duration("request_timeout", c.RequestTimeout),
		slog.String("telemetry", c.Telemetry),
		slog.String("staff_token", c.StaffToken.String()),
		slog.Duration("session_ttl", c.SessionTTL),
		slog.Time("clock_start", c.ClockStart),
	)
}

type reader struct {
	getenv func(string) string
	errs   []error
}

func (r *reader) fail(name, problem string) {
	r.errs = append(r.errs, fmt.Errorf("%s %s", name, problem))
}

func (r *reader) text(name, fallback string) string {
	if v := r.getenv(name); v != "" {
		return v
	}
	return fallback
}

func (r *reader) positiveInt(name string, fallback int) int {
	v := r.getenv(name)
	if v == "" {
		return fallback
	}
	n, err := strconv.Atoi(v)
	if err != nil || n <= 0 {
		r.fail(name, "must be a positive number")
	}
	return n
}

func (r *reader) connections(name string, fallback int32) int32 {
	v := r.getenv(name)
	if v == "" {
		return fallback
	}
	n, err := strconv.ParseInt(v, 10, 32)
	if err != nil || n <= 0 {
		r.fail(name, "must be a positive number")
	}
	return int32(n)
}

func (r *reader) duration(name string, fallback time.Duration) time.Duration {
	v := r.getenv(name)
	if v == "" {
		return fallback
	}
	d, err := time.ParseDuration(v)
	if err != nil || d <= 0 {
		r.fail(name, "must be a positive duration such as 45s")
	}
	return d
}

func (r *reader) instant(name string) time.Time {
	v := r.getenv(name)
	if v == "" {
		return time.Time{}
	}
	t, err := time.Parse(time.RFC3339, v)
	if err != nil {
		r.fail(name, "must be a time such as 2027-01-12T18:40:00Z")
	}
	return t
}

func (r *reader) unix(name string, fallback time.Time) time.Time {
	v := r.getenv(name)
	if v == "" {
		return fallback
	}
	seconds, err := strconv.ParseInt(v, 10, 64)
	if err != nil {
		r.fail(name, "must be a Unix time in seconds")
	}
	return time.Unix(seconds, 0)
}
