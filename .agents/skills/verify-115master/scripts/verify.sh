#!/usr/bin/env bash
set -eu

scripts=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
cd "$scripts/../../../.."
runner=$scripts/run-with-log.sh
browser=$scripts/mock-browser.mjs
scenario=${1:-}

usage() {
  echo '用法：verify.sh launch PORT | live [OPTIONS] | browse URL | SCENARIO URL' >&2
  exit 2
}

case "$scenario" in
  launch) [[ $# == 2 && $2 =~ ^[0-9]+$ ]] || usage ;;
  live) shift ;;
  browse|organize-files|preview-media|file-tabs|preferences|shortcut-sort|drive-keyboard|preview-shortcuts|recent-playback|library-hero|library-favorites|library-filters|library-matching|library-sidebar|library-stills|film-sources|film-rating-sources|libredmm|film-refresh|film-credits|actor-aliases|all) [[ $# == 2 && -n $2 ]] || usage ;;
  *) usage ;;
esac

mkdir -p output/playwright
output=$(mktemp -d "$PWD/output/playwright/verify-115master.XXXXXX")
printf '证据目录：%s\n' "$output"
log=$output/$scenario.log
case "$scenario" in
  launch) exec "$runner" "$log" pnpm dev:mock -- --host 127.0.0.1 --port "$2" --strictPort ;;
  live) exec "$runner" "$log" pnpm --silent playwright:115-live --case open-space "$@" ;;
  browse) exec "$runner" "$log" "$browser" browse "$2" "$output" ;;
  *)
    "$runner" "$output/doctor.log" "$browser" doctor "$2"
    exec "$runner" "$log" pnpm --filter @115master/monkey verify:mock "$2" --case "$scenario" --output-dir "$output"
    ;;
esac
