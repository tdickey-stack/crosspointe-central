#!/bin/zsh
set -eu
cd "${0:A:h}"
export PATH="/usr/local/bin:/opt/homebrew/bin:$PATH"
if ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 24 ? 0 : 1)' 2>/dev/null; then
  echo "Install Node.js 24 or newer before starting this preview."
  exit 1
fi
umask 077
export CONNECT_DATA_DIR="$HOME/Library/Application Support/CrossPointe Central Connect/preview"
export CONNECT_MODE=simulation CONNECT_BIND=127.0.0.1 CONNECT_PORT=43881
mkdir -p "$CONNECT_DATA_DIR"
echo 'Fictional data only. Open http://127.0.0.1:43881/ after startup. Press Control+C to stop.'
exec node app/server.mjs
