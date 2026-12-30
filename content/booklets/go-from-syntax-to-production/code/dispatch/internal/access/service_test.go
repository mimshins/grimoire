package access_test

import (
	"errors"
	"testing"
	"time"

	"example.com/dispatch/internal/access"
	"example.com/dispatch/internal/access/memory"
)

const staffToken = "test-staff-token-0123456789"

func newService(t *testing.T, now *time.Time) *access.Service {
	t.Helper()
	service, err := access.New(access.Deps{
		Repository: memory.New(map[int64]string{212: access.HashPIN("4815")}),
		Now:        func() time.Time { return *now },
		StaffToken: staffToken,
		SessionTTL: time.Hour,
	})
	if err != nil {
		t.Fatal(err)
	}
	return service
}

func TestSessionLifecycle(t *testing.T) {
	now := time.Date(2027, 1, 12, 18, 40, 0, 0, time.UTC)
	service, ctx := newService(t, &now), t.Context()
	first, err := service.SignIn(ctx, 212, "4815")
	if err != nil {
		t.Fatal(err)
	}
	second, err := service.SignIn(ctx, 212, "4815")
	if err != nil || second.Token == first.Token {
		t.Fatalf("second session = %+v, %v", second, err)
	}

	check := func(token string, want access.Caller, wantErr error) {
		t.Helper()
		got, err := service.Authenticate(ctx, token)
		if got != want || !errors.Is(err, wantErr) {
			t.Errorf("Authenticate = %+v, %v; want %+v, %v", got, err, want, wantErr)
		}
	}
	wim := access.Caller{CourierID: 212}
	check(first.Token, wim, nil)
	check(staffToken, access.Caller{Staff: true}, nil)
	check(staffToken+"x", access.Caller{}, access.ErrInvalidToken)
	check("", access.Caller{}, access.ErrInvalidToken)

	if err := service.SignOut(ctx, first.Token); err != nil {
		t.Fatal(err)
	}
	check(first.Token, access.Caller{}, access.ErrInvalidToken)
	check(second.Token, wim, nil)
	now = second.ExpiresAt
	check(second.Token, access.Caller{}, access.ErrInvalidToken)
}

func TestSignInIsLimited(t *testing.T) {
	now := time.Date(2027, 1, 12, 18, 40, 0, 0, time.UTC)
	service, ctx := newService(t, &now), t.Context()
	// A courier who does not exist gets the same answers as a wrong PIN.
	for _, courier := range []int64{212, 999} {
		for range 5 {
			if _, err := service.SignIn(ctx, courier, "0000"); !errors.Is(err, access.ErrBadCredentials) {
				t.Fatalf("courier %d: %v, want ErrBadCredentials", courier, err)
			}
		}
		if _, err := service.SignIn(ctx, courier, "4815"); !errors.Is(err, access.ErrTooManyAttempts) {
			t.Errorf("courier %d, sixth try: %v, want ErrTooManyAttempts", courier, err)
		}
	}
	now = now.Add(15 * time.Minute)
	if _, err := service.SignIn(ctx, 212, "4815"); err != nil {
		t.Errorf("after the window: %v", err)
	}
}

func TestStaffTokenUnset(t *testing.T) {
	service, err := access.New(access.Deps{
		Repository: memory.New(nil), Now: time.Now, SessionTTL: time.Hour,
	})
	if err != nil {
		t.Fatal(err)
	}
	if got, err := service.Authenticate(t.Context(), ""); !errors.Is(err, access.ErrInvalidToken) {
		t.Errorf("empty token with no staff token = %+v, %v", got, err)
	}
}
