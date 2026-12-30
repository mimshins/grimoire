package offer

import (
	"context"
	"os"
	"testing"

	"example.com/lessons/types/sms"
)

type fakeTexter struct{ sent []string }

func (f *fakeTexter) Text(_ context.Context, phone, message string) error {
	f.sent = append(f.sent, phone+": "+message)
	return nil
}

func TestSend(t *testing.T) {
	texts := &fakeTexter{}
	if err := NewService(texts).Send(t.Context(), 1021377, "0612"); err != nil {
		t.Fatal(err)
	}
	want := "0612: Order 1021377 is ready. Reply YES to take it."
	if len(texts.sent) != 1 || texts.sent[0] != want {
		t.Errorf("sent %q, want one message, %q", texts.sent, want)
	}
}

func ExampleService() {
	offers := NewService(sms.NewClient(os.Stdout))
	if err := offers.Send(context.Background(), 1021377, "0612"); err != nil {
		os.Exit(1)
	}
	// Output: SEND 0612 "Order 1021377 is ready. Reply YES to take it."
}
