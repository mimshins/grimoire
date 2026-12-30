#!/bin/sh
# Everything that must pass before Dispatch is built for production. Run it from
# code/, with DATABASE_URL naming a database that the tests may write to.
set -eu
cd dispatch

echo "== format"
unformatted=$(gofmt -l .)
test -z "$unformatted" || { echo "$unformatted"; exit 1; }

echo "== vet and lint"
go vet ./...
golangci-lint run ./...

echo "== unit tests"
env -u DATABASE_URL go test -race ./...

echo "== tests with Postgres"
go test -race -tags integration ./...

echo "== known vulnerabilities"
go tool govulncheck ./...
