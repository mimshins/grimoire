// Command ask-menu searches the menus of five restaurants by words and by
// meaning (chapter 14). It knows the queries in vectors/queries.txt.
package main

import (
	"context"
	"fmt"
	"log"
	"os"
	"strings"
	"time"

	"delivery/pg"
	"delivery/vectors"
)

func main() {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	pool, err := pg.Open(ctx)
	if err != nil {
		log.Fatal(err)
	}
	defer pool.Close()

	model := vectors.Recorded(pool, "all-MiniLM-L6-v2")
	text := strings.Join(os.Args[1:], " ")
	dishes, err := vectors.Search(ctx, pool, model, text, []int64{1, 2, 3, 4, 5})
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println("words  meaning  dish")
	for _, d := range dishes {
		fmt.Printf("%5s  %7s  %s\n", place(d.ByWords), place(d.ByMeaning), d.Name)
	}
}

func place(n *int64) string {
	if n == nil {
		return "-"
	}
	return fmt.Sprint(*n)
}
