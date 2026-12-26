#!/bin/sh
# Prova degli orari, dello spegnimento a mano, di «Identifica», del marchio, delle zone a tempo e delle decisioni di
# webguard.ts: node, senza Electron.
# Uso (dalla radice del repository): sh scripts/test-hours.sh
set -e
OUT=$(mktemp -d)
for m in hours identify brand timedplays output sharedlib; do
  npx -y esbuild@0.24.0 "src/main/onda/$m.ts" --bundle --platform=node --format=cjs --outfile="$OUT/$m.cjs" --log-level=warning
done
HOURS_MODULE="$OUT/hours.cjs" IDENTIFY_MODULE="$OUT/identify.cjs" node --test test/onda/hours.test.cjs
BRAND_MODULE="$OUT/brand.cjs" node --test test/onda/brand.test.cjs
TIMED_MODULE="$OUT/timedplays.cjs" node --test test/onda/timedplays.test.cjs
OUTPUT_MODULE="$OUT/output.cjs" SHAREDLIB_MODULE="$OUT/sharedlib.cjs" node --test test/onda/output.test.cjs
npx -y esbuild@0.24.0 src/main/onda/webguard.ts --bundle --platform=node --format=cjs --outfile="$OUT/webguard.cjs" \
  --alias:electron=./test/onda/electron-stub.cjs --log-level=warning
WEBGUARD_MODULE="$OUT/webguard.cjs" node --test test/onda/webguard.test.cjs
