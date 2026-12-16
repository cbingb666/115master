#!/usr/bin/env bash
set -euo pipefail

version=$(node -p "require('./apps/monkey/package.json').version")
tag="cdn-v$version"
file=115master.vendor.js
dir=apps/monkey/dist/cdn
url="https://fastly.jsdelivr.net/gh/cbingb666/115master@$tag/$file"
test -s "$dir/$file"
digest=$(openssl dgst -sha256 -binary "$dir/$file" | openssl base64 -A)

check_header() {
  local script=$1 expected=$2
  if ! awk -v expected="$expected" '
    $2 == "@require" && index($3, "115master.vendor.js") { count++; actual = $3 }
    $2 == "==/UserScript==" { end = 1; exit }
    END { exit !end || count != (expected != "") || actual != expected }
  ' "$script"; then
    echo "::error::Unexpected CDN dependency in $script (expected: ${expected:-none})"
    exit 1
  fi
}

for suffix in user meta; do
  check_header "apps/monkey/dist/115master.$suffix.js" ""
  check_header "$dir/115master.$suffix.js" "$url#sha256-$digest"
done

case "${1:-}" in
  --check) exit 0 ;;
  --publish) ;;
  *) echo "Usage: $0 --check | --publish" >&2; exit 2 ;;
esac

blob=$(git hash-object -w "$dir/$file")
if git show-ref --verify --quiet "refs/tags/$tag"; then
  if [[ $(git rev-parse "refs/tags/$tag:$file") != "$blob" ]]; then
    echo "::error::$tag already exists with different contents"
    exit 1
  fi
else
  tree=$(printf '100644 blob %s\t%s\n' "$blob" "$file" | git mktree)
  commit=$(git commit-tree "$tree" -m "release: $tag")
  git push origin "$commit:refs/tags/$tag"
fi

download=$(mktemp)
trap 'rm -f "$download"' EXIT
curl --fail --silent --show-error --max-time 25 --retry 6 --retry-all-errors \
  --retry-delay 10 --output "$download" "$url"
cmp "$dir/$file" "$download"
