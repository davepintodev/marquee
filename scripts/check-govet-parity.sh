#!/usr/bin/env bash
set -euo pipefail

config="${1:-.golangci.yml}"
if [[ ! -f "$config" ]]; then
  echo "govet parity check failed: $config not found" >&2
  exit 1
fi

# Read the whole help first: piping it into an awk that exits early kills
# go tool vet with SIGPIPE, which pipefail turns into a failure.
vet_help=$(go tool vet help)
vet_list=$(printf '%s\n' "$vet_help" | awk '
  /^Registered analyzers:/ { in_list = 1; next }
  in_list && /^$/ { if (seen) exit; next }
  in_list && /^    [a-z]/ { seen = 1; print $1 }
' | sort -u)

if [[ -z "$vet_list" ]]; then
  echo "govet parity check failed: could not parse analyzers from 'go tool vet help'" >&2
  exit 1
fi

pinned_list=$(awk '
  /^[[:space:]]*govet:[[:space:]]*$/ { in_govet = 1; next }
  in_govet && /^    [a-zA-Z]/ { in_govet = 0; in_enable = 0 }
  in_govet && /^[[:space:]]*enable:[[:space:]]*$/ { in_enable = 1; next }
  in_enable && /^[[:space:]]*-[[:space:]]+/ {
    sub(/^[[:space:]]*-[[:space:]]+/, "")
    sub(/[[:space:]]*(#.*)?$/, "")
    print
    next
  }
  in_enable && /^[[:space:]]*(#|$)/ { next }
  in_enable { in_enable = 0 }
' "$config" | sort -u)

if [[ -z "$pinned_list" ]]; then
  echo "govet parity check failed: no govet.enable analyzers found in $config" >&2
  exit 1
fi

missing=$(comm -23 <(printf '%s\n' "$vet_list") <(printf '%s\n' "$pinned_list"))
if [[ -n "$missing" ]]; then
  echo "govet parity check failed: missing go vet analyzer(s) in $config:" >&2
  printf '  %s\n' $missing >&2
  exit 1
fi
