#!/bin/sh
# Prints a token that lets its bearer act as a role for one hour (chapter 20):
#   JWT_SECRET=... token.sh api_support
set -eu
secret=${JWT_SECRET:?set it to the key that PostgREST uses}

encode() { openssl base64 -A | tr '+/' '-_' | tr -d '='; }

header=$(printf '{"alg":"HS256","typ":"JWT"}' | encode)
claims=$(printf '{"role":"%s","exp":%d}' "$1" $(($(date +%s) + 3600)) | encode)
signature=$(printf '%s.%s' "$header" "$claims" |
  openssl dgst -sha256 -hmac "$secret" -binary | encode)
echo "$header.$claims.$signature"
