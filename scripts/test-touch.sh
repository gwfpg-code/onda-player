#!/bin/sh
# Prova dello schermo touch (src/main/onda/touch.ts con onda-touch.js e hours.ts) in Electron vero.
# Serve un display: in CI con xvfb-run, in locale dentro una sessione grafica. Electron 43 vuole un processore
# con AVX (sulla VM di collaudo senza AVX esce con "Illegal instruction"): per questo gira su GitHub Actions.
# Uso (dalla radice del repository, dopo npm ci): sh scripts/test-touch.sh
set -e
OUT=$(mktemp -d)
cp src/main/onda/touch.ts src/main/onda/onda-touch.js src/main/onda/hours.ts "$OUT/"
sed -i "s|^import touchSource from .*|const touchSource = require(\"fs\").readFileSync(\"$OUT/onda-touch.js\", \"utf8\");|" "$OUT/touch.ts"
cat > "$OUT/stubs.cjs" <<EOS
module.exports = { sent: [], pkg: { sources: [{ id: "SRC-SCANNER", types: ["barcode.scanned"] }, { id: "SRC-TOUCH", types: ["touch.zone"] }] },
  settings: { hours: null, touch: { pages: [{ label: "Bottega", url: "https://bottega.example/" },
  { label: "Prenota", url: "https://prenota.example/" }], domains: [], idle_s: 15, countdown_s: 4, invite: "Tocca per esplorare" } } };
EOS
printf "%s\n" "const s = require(\"$OUT/stubs.cjs\");" "export function readSettings() { return s.settings; }" > "$OUT/provision.ts"
printf "%s\n" "const s = require(\"$OUT/stubs.cjs\");" "export function currentPackage() { return s.pkg; }" \
  "export function currentLoopWidget() { return s.widget || 0; }" \
  "export function executeLocal(source: string, ip: string, event: any) { s.sent.push({ source, ip, event }); return { result: \"executed\" }; }" > "$OUT/events.ts"
npx -y esbuild@0.24.0 "$OUT/touch.ts" --bundle --platform=node --format=cjs --external:electron --external:"$OUT/stubs.cjs" \
  --outfile="$OUT/touch.cjs" --log-level=warning
PLAYER_MODULE="$OUT/touch.cjs" STUBS="$OUT/stubs.cjs" ${XVFB:-} npx electron --no-sandbox test/onda/touch-harness.cjs | tee "$OUT/log.txt"
grep -q '^DONE' "$OUT/log.txt"
