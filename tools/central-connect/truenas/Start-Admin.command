#!/bin/zsh
set -eu
cd "${0:A:h}"
export PATH="/usr/local/bin:/opt/homebrew/bin:$PATH"
if ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 24 ? 0 : 1)' 2>/dev/null; then
  echo 'Node 24 or newer is required.'
  exit 1
fi
# Avoid changing the running service's start counter on a second double-click.
if /usr/sbin/lsof -nP -iTCP:43883 -sTCP:LISTEN -t >/dev/null; then
  echo 'Port 43883 is in use. Check for an existing Central Connect admin window.'
  exit 1
fi
umask 077
export CONNECT_DATA_DIR="$HOME/Library/Application Support/CrossPointe Central Connect/admin-preview"
export CONNECT_ADMIN=local CONNECT_BIND=127.0.0.1 CONNECT_MODE=simulation CONNECT_PORT=43883
mkdir -p "$CONNECT_DATA_DIR"
exec node app/server.mjs
