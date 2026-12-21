#!/usr/bin/env bash
# The Remotion CLI with every server kept on 127.0.0.1: scripts/remotion.sh render <composition> <output> [flags]
# REMOTION_CHROME: an existing chrome-headless-shell; without it Remotion downloads its own (about 100 MB).
set -euo pipefail
cd "$(dirname "$0")/.."
export NODE_OPTIONS="--require=$PWD/scripts/loopback-only.cjs ${NODE_OPTIONS:-}"
exec node_modules/.bin/remotion "$@" ${REMOTION_CHROME:+--browser-executable="$REMOTION_CHROME"}
