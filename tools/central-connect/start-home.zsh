#!/bin/zsh
set -eu
cd "${0:A:h}"
exec node run-home.mjs --setup
