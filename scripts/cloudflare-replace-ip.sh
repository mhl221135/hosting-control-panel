#!/bin/sh

set -eu

project_dir="$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)"

if ! docker inspect hosting-ui >/dev/null 2>&1; then
  printf 'hosting-ui must be running on this server.\n' >&2
  exit 1
fi

docker exec -i hosting-ui node - "$@" < "$project_dir/scripts/cloudflare-replace-ip.js"
