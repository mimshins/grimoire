// Command maxprocs prints the settings of a program that imports automaxprocs.
package main

import (
	"fmt"

	_ "go.uber.org/automaxprocs"

	"example.com/libs/tuning"
)

func main() { fmt.Println(tuning.Settings()) }
