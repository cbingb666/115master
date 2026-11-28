#!/usr/bin/env bash
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$root"

log=$(mktemp)
trap 'rm -f "$log"' EXIT

run_step() {
  if ! "$@" >>"$log" 2>&1; then
    local status=$?
    cat "$log" >&2
    exit "$status"
  fi
}

run_step pnpm install --frozen-lockfile --prefer-offline --reporter=silent
run_step pnpm exec turbo run build --filter='!@115master/monkey'

printf 'ready\n'
