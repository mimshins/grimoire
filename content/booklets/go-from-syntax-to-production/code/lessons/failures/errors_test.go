package failures

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"
)

var kitchen = Position{52.0912, 5.1214}

// desk returns a Desk for one evening on which Wim's phone sends commas.
func desk() *Desk {
	return &Desk{Dir: "testdata/reports", Log: log.New(os.Stdout, "", 0)}
}

func Example_oneLine() {
	_, err := desk().nearbyOrFail(kitchen, []int{207, 208, 212}, 3000)
	fmt.Println(fmt.Errorf("offer order 1030571: %w", err))
	// Output: offer order 1030571: locate courier 212: bad latitude "52,0907"
}

func Example_unchecked() {
	wim, _ := ParsePosition("52,0907;5,1214")
	fmt.Println(wim, kitchen.Meters(wim)/1000, "km")
	// Output: {0 0} 5812 km
}

func ExampleDesk_Nearby() {
	fmt.Println(desk().Nearby(kitchen, []int{207, 208, 212}, 3000))
	// Output:
	// leaving out courier 212: bad latitude "52,0907"
	// [207 208]
}

func TestReport(t *testing.T) {
	d := &Desk{Dir: t.TempDir()}
	if _, err := d.report(212); !errors.Is(err, ErrNoPosition) || errors.Is(err, os.ErrNotExist) {
		t.Errorf("no file: got %v, want ErrNoPosition and nothing about files", err)
	}
	if err := os.Mkdir(filepath.Join(d.Dir, "212"), 0o700); err != nil {
		t.Fatal(err)
	}
	if _, err := d.report(212); err == nil || errors.Is(err, ErrNoPosition) {
		t.Errorf("unreadable file: got %v, want another error", err)
	}
}

func Example_is() {
	offers := NewOffers(3000)
	offers.taken[1030571] = 212 // Wim has it

	err := offers.Accept(1030571, 208, 1200)
	err = fmt.Errorf("accept order 1030571: %w", err)
	fmt.Println(err)
	fmt.Println(err == ErrTaken, errors.Is(err, ErrTaken))
	// Output:
	// accept order 1030571: already taken by courier 212
	// false true
}

func Example_asType() {
	err := NewOffers(3000).Accept(1030571, 208, 4100)
	err = fmt.Errorf("accept order 1030571: %w", err)

	if far, ok := errors.AsType[*TooFarError](err); ok {
		fmt.Println(far.Meters-far.Limit, "m too far")
	}

	var far *TooFarError
	if errors.As(err, &far) {
		fmt.Println(far.Meters-far.Limit, "m too far")
	}
	// Output:
	// 1100 m too far
	// 1100 m too far
}

func Example_timeout() {
	err := fmt.Errorf("ask for the route: %w", context.DeadlineExceeded)
	slow, ok := errors.AsType[interface {
		error
		Timeout() bool
	}](err)
	fmt.Println(ok && slow.Timeout())
	// Output: true
}

func Example_notExist() {
	_, err := os.Open("reports/212")
	fmt.Println(err)
	fmt.Println(errors.Is(err, os.ErrNotExist))

	inner := errors.Unwrap(err)
	fmt.Printf("%T %v\n", inner, inner == os.ErrNotExist)
	// Output:
	// open reports/212: no such file or directory
	// true
	// syscall.Errno false
}

func Example_equalText() {
	a, b := errors.New("already taken"), errors.New("already taken")
	fmt.Println(a == b, errors.Is(a, b))
	// Output: false false
}

func TestAnswer(t *testing.T) {
	tests := []struct {
		err    error
		status int
		text   string
	}{
		{nil, 200, "It's yours."},
		{fmt.Errorf("%w by courier 212", ErrTaken), 409, "Somebody was faster."},
		{&TooFarError{4100, 3000}, 403, "You're 1100 m too far away."},
		{errors.New("disk on fire"), 500, "That didn't work. Try again."},
	}
	for _, tt := range tests {
		status, text := answer(tt.err)
		if status != tt.status || text != tt.text {
			t.Errorf("answer(%v) = %d %q, want %d %q", tt.err, status, text, tt.status, tt.text)
		}
	}
}

func ExampleShift_Validate() {
	at := func(hour int) time.Time { return time.Date(2027, 1, 12, hour, 0, 0, 0, time.UTC) }
	err := Shift{Start: at(17), End: at(9)}.Validate()
	fmt.Println(err)
	fmt.Println(Shift{"north", at(17), at(23), []int{212}}.Validate())
	// Output:
	// zone is empty
	// ends at Tue 09:00, not after its start at Tue 17:00
	// nobody is working
	// <nil>
}

// fullDisk accepts every write and reports the trouble when it is closed.
type fullDisk struct{ io.Writer }

func (fullDisk) Close() error { return syscall.ENOSPC }

func Example_close() {
	lines := []string{"212;312.40"}
	fmt.Println("hope: ", writeAndHope(fullDisk{io.Discard}, lines))
	fmt.Println("close:", writeAndClose(fullDisk{io.Discard}, lines))
	// Output:
	// hope:  <nil>
	// close: no space left on device
}

func TestWritePayouts(t *testing.T) {
	path := filepath.Join(t.TempDir(), "payouts")
	if err := WritePayouts(path, []string{"207;290.00", "212;312.40"}); err != nil {
		t.Fatal(err)
	}
	got, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if want := "207;290.00\n212;312.40\n"; string(got) != want {
		t.Errorf("file holds %q, want %q", got, want)
	}
}

func ExampleRun() {
	err := Run("export", func() error {
		var hours []int
		fmt.Println(hours[0])
		return nil
	})
	first, _, _ := strings.Cut(err.Error(), "\n")
	fmt.Println(first)
	// Output:
	// job export: panic: runtime error: index out of range [0] with length 0
}

func TestRunShowsWhereItPanicked(t *testing.T) {
	err := Run("x", func() error { panic("y") })
	if !strings.Contains(err.Error(), "TestRunShowsWhereItPanicked") {
		t.Errorf("no useful stack in %v", err)
	}
	if err := Run("x", func() error { return ErrTaken }); err != ErrTaken {
		t.Errorf("Run returned %v, want the job's own error", err)
	}
}

// TestPrograms runs what the chapter tells the reader to run.
func TestPrograms(t *testing.T) {
	if testing.Short() {
		t.Skip("builds programs")
	}
	tests := []struct {
		command string
		want    string // parts of the output, with "..." between them
		exit    int
	}{
		{"run ./fatal", "bad hours \"five\"\nexit status 1\n", 1},
		{"run ./run", "paid 6 hours\npaid 4 hours\npayout: bad hours \"five\"\nexit status 1\n", 1},
		{"run ./crash", "panic: runtime error: index out of range [0] with length 0\n\ngoroutine " +
			"\n...\nmain.main.func1.1()\n\n...\nexit status 2\n", 1},
		{"run -tags broken ./star", "deliver: 12 minutes late\n0 false\n", 0},
		{"fix -errorsastype -diff .", "-\tvar far *TooFarError\n-\tif errors.As(err, &far) {\n" +
			"+\tif far, ok := errors.AsType[*TooFarError](err); ok {\n", 1},
		{"vet -tags broken ./star", "star/main.go:18:30: %w wants operand of error type lateError, " +
			"not pointer type *lateError (defeats errors.Is)\n", 1},
		{"build -tags broken -o " + os.DevNull + " ./value", "value/main.go:15:27: failures.TooFarError " +
			"does not satisfy error (method Error has pointer receiver)\n", 1},
	}
	for _, tt := range tests {
		t.Run(tt.command, func(t *testing.T) {
			var out bytes.Buffer
			cmd := exec.CommandContext(t.Context(), "go", strings.Fields(tt.command)...)
			cmd.Stdout, cmd.Stderr = &out, &out
			cmd.Run() // some of these are meant to fail, so the exit code is checked below
			if got := cmd.ProcessState.ExitCode(); got != tt.exit {
				t.Errorf("exit %d, want %d", got, tt.exit)
			}
			for part := range strings.SplitSeq(tt.want, "\n...\n") {
				if !strings.Contains(out.String(), part) {
					t.Errorf("no %q in\n%s", part, &out)
				}
			}
		})
	}
}
