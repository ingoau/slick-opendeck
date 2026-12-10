#!/bin/sh
# Builds dist/io.github.ingoau.slick.streamDeckPlugin (a zip of the .sdPlugin folder), which
# OpenDeck installs from Plugins → Install from file.
set -eu
cd "$(dirname "$0")/.."
PLUGIN=io.github.ingoau.slick.sdPlugin
mkdir -p dist
rm -f "dist/io.github.ingoau.slick.streamDeckPlugin"
zip -qr -X "dist/io.github.ingoau.slick.streamDeckPlugin" "$PLUGIN" -x '*.DS_Store' -x "$PLUGIN/logs/*"
echo "Built dist/io.github.ingoau.slick.streamDeckPlugin"
