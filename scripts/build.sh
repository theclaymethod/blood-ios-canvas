#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
BLOOD="${BLOOD:-$HOME/.blood/toolchains/v0.0.27/blood}"
"$BLOOD" build -o ios_canvas "$@"
