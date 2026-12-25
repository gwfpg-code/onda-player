#!/bin/sh
# Prova delle protezioni della finestra del player (src/main/onda/webguard.ts) in Electron vero, con un sito ostile.
# Serve un display: in CI con xvfb-run. Electron 43 vuole un processore con AVX: per questo gira su GitHub Actions.
# Uso (dalla radice del repository, dopo npm ci): sh scripts/test-webguard.sh
set -e
OUT=$(mktemp -d)
npx -y esbuild@0.24.0 src/main/onda/webguard.ts --bundle --platform=node --format=cjs --external:electron \
  --outfile="$OUT/webguard.cjs" --log-level=warning
WEBGUARD_MODULE="$OUT/webguard.cjs" ${XVFB:-} npx electron --no-sandbox test/onda/webguard-harness.cjs | tee "$OUT/log.txt"
grep -q '^DONE' "$OUT/log.txt"
