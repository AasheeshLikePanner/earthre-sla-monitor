#!/usr/bin/env bash
# Run against a configured ingest endpoint: INGEST_URL=https://.../functions/v1/ingest ./scripts/smoke.sh
set -euo pipefail
: "${INGEST_URL:?Set INGEST_URL to the ingest function URL}"
root="$(cd "$(dirname "$0")/.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
request() {
  local expected="$1"; shift
  local status
  status="$(curl --max-time 30 --silent --show-error --output "$tmp/body" --write-out '%{http_code}' "$@")"
  if [[ "$status" != "$expected" ]]; then
    printf 'Expected HTTP %s, got %s: ' "$expected" "$status" >&2
    cat "$tmp/body" >&2
    exit 1
  fi
}
for file in "$root"/data/*.csv; do
  # A previous smoke run may already have ingested this exact byte sequence.
  status="$(curl --silent --show-error --output "$tmp/body" --write-out '%{http_code}' -H 'Content-Type: text/csv' --data-binary "@$file" "$INGEST_URL?filename=$(basename "$file")")"
  [[ "$status" == 201 || "$status" == 200 ]] || { cat "$tmp/body" >&2; exit 1; }
  request 200 -H 'Content-Type: text/csv' --data-binary "@$file" "$INGEST_URL?filename=$(basename "$file")"
  python3 -c 'import json,sys; assert json.load(open(sys.argv[1]))["duplicate"] is True' "$tmp/body"
  printf 'OK %s and duplicate\n' "$(basename "$file")"
done
: > "$tmp/empty"
printf '\000\377' > "$tmp/binary"
dd if=/dev/zero of="$tmp/oversize" bs=2097153 count=1 2>/dev/null
dd if=/dev/zero of="$tmp/oversize-chunked" bs=1048576 count=6 2>/dev/null
request 422 -H 'Content-Type: text/csv' --data-binary "@$tmp/empty" "$INGEST_URL"
request 415 -H 'Content-Type: text/csv' --data-binary "@$tmp/binary" "$INGEST_URL"
request 413 -H 'Expect:' -H 'Content-Type: text/csv' --data-binary "@$tmp/oversize" "$INGEST_URL"
python3 -c 'import json,sys; assert json.load(open(sys.argv[1]))["error"]["code"] == "file_too_large"' "$tmp/body"
request 413 -H 'Expect:' -H 'Transfer-Encoding: chunked' -H 'Content-Type: text/csv' --data-binary "@$tmp/oversize-chunked" "$INGEST_URL"
python3 -c 'import json,sys; assert json.load(open(sys.argv[1]))["error"]["code"] == "file_too_large"' "$tmp/body"
request 204 -D "$tmp/headers" -X OPTIONS "$INGEST_URL"
tr -d '\r' < "$tmp/headers" | grep -qi '^access-control-allow-origin:'
request 405 "$INGEST_URL"
printf 'OK empty, binary, oversize, CORS and method checks\n'
