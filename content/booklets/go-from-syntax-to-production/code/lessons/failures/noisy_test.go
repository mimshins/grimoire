package failures

import (
	"errors"
	"fmt"
	"log"
	"os"
	"strings"
)

// noisy is the first version of the offers, which logs on every floor.
type noisy struct {
	log     *log.Logger
	reports map[int]string
}

func (n *noisy) position(courier int) (Position, error) {
	p, err := ParsePosition(n.reports[courier])
	if err != nil {
		n.log.Printf("could not get position of courier %d", courier)
		return p, errors.New("error getting position")
	}
	return p, nil
}

func (n *noisy) nearby(couriers []int) ([]Position, error) {
	var found []Position
	for _, id := range couriers {
		p, err := n.position(id)
		if err != nil {
			n.log.Printf("failed to find nearby couriers: %v", err)
			return nil, err
		}
		found = append(found, p)
	}
	return found, nil
}

func (n *noisy) offer(order int, couriers []int) error {
	if _, err := n.nearby(couriers); err != nil {
		n.log.Printf("ERROR: offer failed for order %d", order)
		return errors.New("offer failed")
	}
	return nil
}

func (n *noisy) handle(order int, couriers []int) error {
	if err := n.offer(order, couriers); err != nil {
		n.log.Printf("failed to handle offer: %v", err)
		return errors.New("internal error")
	}
	return nil
}

func Example_noisy() {
	n := &noisy{log.New(os.Stdout, "", 0), map[int]string{212: "52,0907;5,1214"}}
	if err := n.handle(1030571, []int{212}); err != nil {
		n.log.Printf("POST /orders/1030571/offer: %v", err)
	}
	// Output:
	// could not get position of courier 212
	// failed to find nearby couriers: error getting position
	// ERROR: offer failed for order 1030571
	// failed to handle offer: offer failed
	// POST /orders/1030571/offer: internal error
}

func Example_piledUp() {
	err := errors.New(`bad latitude "52,0907"`)
	for _, step := range []string{"get position", "find couriers", "offer order"} {
		err = fmt.Errorf("failed to %s: %w", step, err)
	}
	fmt.Println(strings.ReplaceAll(err.Error(), ": failed", ":\nfailed"))
	// Output:
	// failed to offer order:
	// failed to find couriers:
	// failed to get position: bad latitude "52,0907"
}
