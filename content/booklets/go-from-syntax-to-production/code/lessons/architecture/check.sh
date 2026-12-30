#!/usr/bin/env bash
# Applies every patch of this chapter to a fresh copy, tests it, and prints the
# counts that the chapter quotes. With DATABASE_URL it tests with Postgres too.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
code=$(cd "$here/../.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
tags=; [ -z "${DATABASE_URL:-}" ] || tags=-tags=integration # unquoted below: empty means no flag
cp -R "$code/money" "$work/money"

# with <name> <service> <patch>... makes a patched copy and enters it.
with() {
	local to=$work/$1 from=$code/$2
	shift 2
	cp -R "$from" "$to"
	cd "$to"
	cat "$@" </dev/null | patch -s -E -p1
	if [ "${from##*/}" = dispatch ]; then
		export GOWORK=$to/go.work
		printf '%s\n' 'go 1.27.5' 'use .' 'use ../money' 'use ../money/v2' \
			'replace example.com/money/v2 v2.0.0 => ../money/v2' >"$GOWORK"
	else
		export GOWORK=off
	fi
}

sources() { find "$1" -name '*.go' | grep -v -e internal/access -e httpx/auth.go; }
isTest='_test\.go$|test/[a-z]*\.go$'
lines() { xargs cat | wc -l | tr -d ' '; }

echo "== Lines left in internal/dispatch"
with cut dispatch-flat /dev/null
echo "nothing moved: $(sources internal/dispatch | grep -vE "$isTest" | lines)"
for step in "$here"/steps/*.patch; do
	patch -s -E -p1 <"$step"
	[ -z "$(gofmt -l .)" ]
	go vet $tags ./...
	go test -count=1 $tags ./... >/dev/null
	echo "$(basename "$step"): $(sources internal/dispatch | grep -vE "$isTest" | lines)"
done

echo "== The other patches"
for p in "paid dispatch-flat" "bonus-flat dispatch-flat" \
	"bonus-modules dispatch" "slow dispatch" "blind dispatch"; do
	set -- $p
	with "$1" "$2" "$here/$1.patch"
	[ -z "$(gofmt -l .)" ]
	go vet $tags ./...
	# The blind test can pass without the lock, and that is its point.
	[ "$1" = blind ] || go test -count=1 $tags ./... >/dev/null
	echo "$1: ok, $(git apply --numstat "$here/$1.patch" |
		awk '{f++; a+=$1; d+=$2} END {print f " files, " a "+ " d "-"}')"
done

# covered <pattern> prints the share of statements that ran, in files that match.
covered() {
	awk -v want="$1" 'NR > 1 && $1 ~ want && $1 !~ /memory\/|internal\/access|httpx\/auth/ {
		n[$1] = $2; if ($3 > 0) ran[$1] = $2
	} END { for (b in n) { all += n[b]; hit += ran[b] }; printf "%.1f\n", 100 * hit / all }' cover.out
}

echo "== The bill"
for service in dispatch-flat dispatch; do
	with "bill-$service" "$service" /dev/null
	echo "-- $service"
	echo "files:      $(sources . | grep -cvE "$isTest")"
	echo "lines:      $(sources . | grep -vE "$isTest" | lines)"
	echo "test lines: $(sources . | grep -E "$isTest" | lines)"
	echo "packages:   $(sources . | xargs -n1 dirname | sort -u | wc -l | tr -d ' ')"
	echo "interfaces: $(sources . | grep -vE "$isTest" | xargs cat | grep -cE '^type .* interface \{')"
	echo "longest:    $(sources . | grep -vE "$isTest" | xargs wc -l | grep -v total | sort -n | tail -1)"
	go test -count=1 -coverpkg=./... -coverprofile=cover.out ./... >/dev/null
	echo "covered without Postgres: $(covered .)"
done
echo "the cores:  $(covered 'internal/(shifts|offers|tracking|payouts)/[a-z]*\.go')"
echo "postgres:   $(covered 'internal/(shifts|offers|tracking|payouts)/postgres/')"
echo "memory:     $(cat internal/{shifts,offers,tracking,payouts}/memory/memory.go | wc -l | tr -d ' ') lines"
