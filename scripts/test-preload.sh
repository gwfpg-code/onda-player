#!/bin/sh
# Preload vero con la sandbox accesa, in Electron vero, e avvio dell'intero player (dopo npm run build).
# Niente --no-sandbox qui: chrome-sandbox deve essere di root e setuid (lo prepara il workflow).
set -e
LOG=$(mktemp)
${XVFB:-} npx electron test/onda/preload-harness.cjs | tee "$LOG"
grep -q '^DONE' "$LOG"
# il player intero, senza un Onda che risponde: la sua pagina deve partire e dirlo al processo principale
python3 scripts/fake-onda.py 8765 "$LOG.onda" & SRV=$!
HOME=$(mktemp -d) ONDA_URL=http://127.0.0.1:8765 timeout -k 5 50 ${XVFB:-} npx electron . > "$LOG.player" 2>&1 || true
kill $SRV
grep -iE "preload|sandbox|renderer-ready|Unable to load" "$LOG.player" | cut -c1-300 | head -40 || true
echo "righe: $(wc -l < "$LOG.player")"; tail -c 3000 "$LOG.player"
grep -q 'POST /api/player/hello' "$LOG.onda" && echo 'ok   il player si presenta a Onda'
if grep -qi 'Unable to load preload' "$LOG.player"; then echo 'NO   preload non caricato'; exit 1; fi
