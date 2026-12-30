package closure

import (
	"fmt"
	"testing"
)

func ExampleNew() {
	careful := []Option{WithTries(5), WithTimeout(10e9)}
	c := New("https://api.bank.example/v1", "t", append(careful, WithTries(1))...)
	fmt.Println(c.settings.tries, c.settings.timeout)
	// Output: 1 10s
}

func TestCompare(t *testing.T) {
	defer func() { t.Log(recover()) }()
	var a, b any = WithTries(1), WithTries(1)
	t.Logf("%v", a)
	t.Log(a == b)
}
