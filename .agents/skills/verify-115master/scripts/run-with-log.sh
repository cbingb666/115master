#!/usr/bin/env bash

if (( $# < 2 )); then
  printf '用法：run-with-log.sh LOG COMMAND [ARG ...]\n' >&2
  exit 2
fi

log_path=$1
shift
: > "$log_path" || exit 1

# A foreground Ctrl+C also reaches the command. Keep the wrapper alive to record its exit.
trap ':' INT
"$@" 2>&1 | tee -a "$log_path"
pipeline_status=("${PIPESTATUS[@]}")
printf '\nexit=%d\n' "${pipeline_status[0]}" | tee -a "$log_path"
log_status=$?

if (( pipeline_status[0] != 0 )); then
  exit "${pipeline_status[0]}"
fi
if (( pipeline_status[1] != 0 )); then
  exit "${pipeline_status[1]}"
fi
exit "$log_status"
