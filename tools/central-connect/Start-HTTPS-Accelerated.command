#!/bin/zsh
cd "${0:A:h}" || exit 1
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
if ! command -v node >/dev/null; then
  echo 'Install Node.js 24 or newer, then reopen this launcher.'
  exit 1
fi
exec /usr/bin/caffeinate -i node run-home-https.mjs --fast-returns
