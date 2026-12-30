//go:build broken

package late_test

import (
	"errors"
	"testing"
	"time"

	"example.com/lessons/testing/late"
)

func TestCheck(t *testing.T) {
	tests := []struct {
		name      string
		waited    time.Duration
		lastPage  time.Duration // before now, 0 for never
		pagerErr  error
		wantErr   bool
		wantTexts int
	}{
		{name: "fresh", waited: 9 * time.Minute},
		{name: "late", waited: 10 * time.Minute, wantTexts: 1},
		{name: "paged just now", waited: 20 * time.Minute, lastPage: time.Minute},
		{name: "no signal", waited: 10 * time.Minute, pagerErr: errors.New("no signal"),
			wantErr: true, wantTexts: 7},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			now := soup.ReadyAt.Add(tt.waited)
			log := fakeLog{}
			if tt.lastPage > 0 {
				log[soup.ID] = now.Add(-tt.lastPage)
			}
			phone := &fakePhone{err: tt.pagerErr}
			w := late.Watch{Queue: fakeQueue{soup}, Log: log, Pager: phone,
				Now: func() time.Time { return now }}
			err := w.Check(t.Context())
			if tt.wantErr {
				if err == nil {
					t.Error("Check succeeded")
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if len(phone.texts) != tt.wantTexts {
				t.Errorf("%d texts, want %d", len(phone.texts), tt.wantTexts)
			}
		})
	}
}
