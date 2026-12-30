#!/usr/bin/env bash
# Publishes every version of money that chapter 13 talks about to a proxy in a
# new scratch directory, and prints each command with its real output. Nothing
# leaves the machine. It needs Go, git, and the network for a few tools.
set -euo pipefail

code=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d)
exp=v0.0.0-20261221221335-b60be12c2001

run() { # a command that has to work
	printf '\n$ %s\n' "$*"
	"$@" 2>&1
}
fails() { # a command that has to fail
	printf '\n$ %s\n' "$*"
	if "$@" 2>&1; then
		echo "walkthrough: this should have failed" >&2
		exit 1
	fi
}
title() { printf '\n== %s\n' "$*"; }
edit() { sed "$1" "$2" >"$2.new" && mv "$2.new" "$2"; }

# checkout puts the source of one release of money into $work/money.
checkout() {
	rm -rf "$work/money"
	cp -R "$code/money" "$work/money"
	case $1 in v0.* | v1.*) rm -rf "$work/money/v2" ;; esac
	# v1.0.0 is v0.2.0 with a promise: not one line differs.
	local patch="$code/modproxy/releases/${1/v1.0.0/v0.2.0}.patch"
	if [ -f "$patch" ]; then (cd "$work/money" && git apply "$patch"); fi
	(cd "$work/money" && go vet ./... && go test ./... >/dev/null)
}

# Run the toolchain itself, or an empty module cache would download it again.
go_root=$(cd "$code/modproxy" && go env GOROOT)
export PATH="$work/bin:$go_root/bin:$PATH" GOTOOLCHAIN=local GOWORK=off
export GIT_CEILING_DIRECTORIES="$work"
export GOBIN="$work/bin"
go install "golang.org/x/exp/cmd/gorelease@$exp"
go install "golang.org/x/exp/cmd/apidiff@$exp"
(cd "$code/modproxy" && go install .)

title "What the tool sees"
cd "$code/modproxy"
run apidiff ./compat/old ./compat/new

# From here on, the go command asks our proxy first. The | sends it on to the
# public one after any error, such as a file that does not exist.
export GOENV=off GOPROXY="file://$work/proxy|https://proxy.golang.org"
export GONOSUMDB=example.com
export GOMODCACHE="$work/cache" GOFLAGS=-modcacherw

title "An example that lies"
checkout v1.1.0
cd "$work/money"
edit 's/Output: 3.46 EUR/Output: 3.47 EUR/' example_test.go
fails go test .

title "v0.1.0"
checkout v0.1.0
cd "$work"
run modproxy -dir money v0.1.0
run ls proxy/example.com/money/@v
run cat proxy/example.com/money/@v/v0.1.0.info
echo

mkdir -p orders/invoice orders/total orders/price
cat >orders/invoice/main.go <<'END'
// Command invoice prints the commission on one order.
package main

import (
	"fmt"
	"log"

	"example.com/money"
)

func main() {
	food := money.New(3850, money.EUR)
	fee, err := food.MulRate(9, 100)
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println(fee.Decimal(), fee.CurrencyCode())
}
END
cat >orders/total/main.go <<'END'
// Command total adds up the fees in a file, one per line.
package main

import (
	"fmt"
	"log"
	"os"
	"strings"

	"example.com/money"
)

func main() {
	log.SetFlags(0)
	saved, err := os.ReadFile(os.Args[1])
	if err != nil {
		log.Fatal(err)
	}
	var sum money.Amount
	for line := range strings.Lines(string(saved)) {
		var fee money.Amount
		if err := fee.UnmarshalText([]byte(strings.TrimSpace(line))); err != nil {
			log.Fatal(err)
		}
		if sum, err = sum.Add(fee); err != nil {
			log.Fatal(err)
		}
	}
	fmt.Println(sum)
}
END
cd orders
run go mod init example.com/orders
run cat go.mod
run go get example.com/money@latest
run cat go.sum
run go run ./invoice

title "v0.2.0"
checkout v0.2.0
cd "$work/money"
run gorelease
cd "$work"
run modproxy -dir money v0.2.0
cd orders
run go get example.com/money@latest
fails go build ./...
edit 's/MulRate(9, 100)/MulRate(9, 100, money.HalfUp)/' invoice/main.go
run go run ./invoice

title "v1.0.0"
checkout v1.0.0
cd "$work/money"
run gorelease -version=v1.0.0
cd "$work"
run modproxy -dir money v1.0.0

title "v1.1.0"
checkout v1.1.0
cd "$work/money"
run go doc -short .
run gorelease
fails gorelease -version=v1.0.1
cd "$work"
run modproxy -dir money v1.1.0
cd orders
run go get example.com/money@latest
fails go fix -diff ./...
run go fix ./...
run go run ./invoice

printf '3.47 EUR\n3.56 EUR\n' >fees.txt
run go run ./total fees.txt

title "v1.1.1, the bad one"
checkout v1.1.1
cd "$work/money"
run go test ./...
run gorelease
cd "$work"
run modproxy -dir money v1.1.1
cd orders
run go get example.com/money@latest
fails go run ./total fees.txt

title "Moving the tag"
checkout v1.1.0
cd "$work"
fails modproxy -dir money v1.1.1
cp -R proxy proxy.before
rm proxy/example.com/money/@v/v1.1.1.*
run modproxy -dir money v1.1.1
cd orders
GOMODCACHE="$work/ci-cache" fails go build ./...
cd "$work"
rm -rf proxy && mv proxy.before proxy

title "v1.1.2, a retraction"
checkout v1.1.2
cd "$work"
run cat money/go.mod
(cd money && run gorelease -base=v1.1.1)
(cd money && run gorelease -base=v1.1.0 -version=v1.1.2)
run modproxy -dir money v1.1.2
cd orders
run go build ./...
run go list -m -u example.com/money
run go list -m -u -f '{{.Retracted}}' example.com/money
run go list -m -versions example.com/money
run go list -m -versions -retracted example.com/money
run go get example.com/money@v1.1.1
run go get example.com/money@latest
run go run ./total fees.txt

title "Why version 2"
cat >price/main.go <<'END'
// Command price prints an amount that is stored as two columns.
package main

import (
	"fmt"
	"log"
	"os"
	"strconv"

	"example.com/money"
)

func main() {
	log.SetFlags(0)
	minor, err := strconv.ParseInt(os.Args[1], 10, 64)
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println(money.New(minor, money.Currency(os.Args[2])))
}
END
run go run ./price 48000 JPY
run go run ./price 48000 jpy

title "v2.0.0"
checkout v2.0.0
cd "$work"
fails modproxy -dir money v2.0.0
(cd money/v2 && run gorelease -base=example.com/money@v1.1.2 -version=v2.0.0)
run modproxy -dir money/v2 v2.0.0
cd orders
run go list -m -u example.com/money

title "v1.1.3, a deprecation"
cd "$work"
git -C money apply "$code/modproxy/releases/v1.1.3.patch"
(cd money && run gorelease)
run modproxy -dir money v1.1.3
run unzip -l proxy/example.com/money/@v/v1.1.3.zip
cd orders
run go list -m -u all
run go get example.com/money@latest

title "Moving to v2"
run go get example.com/money/v2@latest
edit 's|"example.com/money"|"example.com/money/v2"|' invoice/main.go
edit 's|"example.com/money"|"example.com/money/v2"|' total/main.go
run go build ./...
run go list -m all
edit 's|"example.com/money"|"example.com/money/v2"|' price/main.go
fails go build ./...
edit 's|^	fmt.Println(money.New(minor, .*|	currency, err := money.ParseCurrency(os.Args[2])\
	if err != nil {\
		log.Fatal(err)\
	}\
	fmt.Println(money.New(minor, currency))|' price/main.go
test -z "$(gofmt -l .)"
run go vet ./...
fails go run ./price 48000 jpy
run go run ./price 48000 JPY
run go run ./total fees.txt
run go mod tidy
run cat go.mod

title "The go line of a library"
mkdir "$work/menu"
cd "$work/menu"
run go mod init example.com/menu
run go mod edit -go=1.26.0
run go get example.com/money/v2
cd "$work/money/v2"
run go mod edit -go=1.26.0
run go build ./...
fails go vet ./...

title "The same proxy over HTTP"
cd "$work"
modproxy -http 127.0.0.1:8113 &
trap 'kill $!' EXIT
until (exec 3<>/dev/tcp/127.0.0.1/8113) 2>/dev/null; do sleep 0.1; done
export GOPROXY=http://127.0.0.1:8113
cd orders
run go list -m -versions example.com/money
fails go list -m example.com/tips@latest

title "Done. The proxy and both modules are in $work"
