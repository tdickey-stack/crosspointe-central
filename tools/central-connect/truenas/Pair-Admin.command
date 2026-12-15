#!/bin/zsh
set -eu
umask 077
cd "${0:A:h}"
export PATH="/usr/local/bin:/opt/homebrew/bin:$PATH"
echo 'Choose a new Central Connect password. Keep it in your password manager.'
echo 'Use at least 15 characters. Do not reuse your TrueNAS password.'
for attempt in 1 2 3; do
  read -rs 'first?New Central Connect password (hidden): '
  echo
  read -rs 'second?Confirm password (hidden): '
  echo
  if [[ "$first" == "$second" ]] && builtin printf '%s' "$first" | node setup-account.mjs "$1" "$2"; then
    unset first second
    echo 'Administrator prepared. You can close this window.'
    exit 0
  fi
  echo 'Check the length and that both entries match.'
done
exit 1
