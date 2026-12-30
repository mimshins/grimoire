package friday

import (
	"errors"
	"testing"
	"time"

	"go.uber.org/mock/gomock"
)

var soup = Order{
	ID: 1032018, Restaurant: "Quiet Table",
	ReadyAt: time.Date(2026, 11, 27, 18, 31, 0, 0, time.UTC),
}

type mocks struct {
	queue *MockQueue
	log   *MockLog
	pager *MockPager
}

// newWatch returns a Watch on mocks, some minutes after the soup was ready.
func newWatch(t *testing.T, minutes int) (*Watch, mocks, time.Time) {
	ctrl := gomock.NewController(t)
	m := mocks{NewMockQueue(ctrl), NewMockLog(ctrl), NewMockPager(ctrl)}
	now := soup.ReadyAt.Add(time.Duration(minutes) * time.Minute)
	return &Watch{m.queue, m.log, m.pager, func() time.Time { return now }}, m, now
}

func TestLateOrderPages(t *testing.T) {
	w, m, now := newWatch(t, 10)
	m.queue.EXPECT().Waiting(gomock.Any()).Return([]Order{soup}, nil)
	m.log.EXPECT().Last(gomock.Any(), soup.ID).Return(time.Time{}, nil)
	m.pager.EXPECT().Page(gomock.Any(), gomock.Any()).Return(nil)
	m.log.EXPECT().Record(gomock.Any(), soup.ID, now).Return(nil)

	if err := w.Check(t.Context()); err != nil {
		t.Fatal(err)
	}
}

func TestSilenceAfterAPage(t *testing.T) {
	w, m, now := newWatch(t, 20)
	m.queue.EXPECT().Waiting(gomock.Any()).Return([]Order{soup}, nil)
	m.log.EXPECT().Last(gomock.Any(), soup.ID).Return(now.Add(-time.Minute), nil)

	if err := w.Check(t.Context()); err != nil {
		t.Fatal(err)
	}
}

func TestFreshOrderIsLeftAlone(t *testing.T) {
	w, m, _ := newWatch(t, 9)
	m.queue.EXPECT().Waiting(gomock.Any()).Return([]Order{soup}, nil)

	if err := w.Check(t.Context()); err != nil {
		t.Fatal(err)
	}
}

func TestQueueFails(t *testing.T) {
	w, m, _ := newWatch(t, 10)
	broken := errors.New("broken")
	m.queue.EXPECT().Waiting(gomock.Any()).Return(nil, broken)

	if err := w.Check(t.Context()); !errors.Is(err, broken) {
		t.Errorf("Check = %v, want %v", err, broken)
	}
}

func TestPagerFails(t *testing.T) {
	w, m, _ := newWatch(t, 10)
	broken := errors.New("broken")
	m.queue.EXPECT().Waiting(gomock.Any()).Return([]Order{soup}, nil)
	m.log.EXPECT().Last(gomock.Any(), soup.ID).Return(time.Time{}, nil)
	m.pager.EXPECT().Page(gomock.Any(), gomock.Any()).Return(broken)

	if err := w.Check(t.Context()); !errors.Is(err, broken) {
		t.Errorf("Check = %v, want %v", err, broken)
	}
}

func TestRecordFails(t *testing.T) {
	w, m, now := newWatch(t, 10)
	broken := errors.New("broken")
	m.queue.EXPECT().Waiting(gomock.Any()).Return([]Order{soup}, nil)
	m.log.EXPECT().Last(gomock.Any(), soup.ID).Return(time.Time{}, nil)
	m.pager.EXPECT().Page(gomock.Any(), gomock.Any()).Return(nil)
	m.log.EXPECT().Record(gomock.Any(), soup.ID, now).Return(broken)

	if err := w.Check(t.Context()); !errors.Is(err, broken) {
		t.Errorf("Check = %v, want %v", err, broken)
	}
}
