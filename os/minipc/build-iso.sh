#!/bin/sh
# Onda: immagine d'installazione per i mini PC Linux (Debian 13 netinst + Onda Player + installazione automatica).
#
#   sh os/minipc/build-iso.sh <onda-player.deb> <uscita.iso>
#
# Serve xorriso. Scarica l'ISO netinst ufficiale di Debian (verificata con SHA256SUMS di cdimage.debian.org; si
# può dare una copia già scaricata con NETINST=percorso) e le aggiunge preseed, menu di avvio e la cartella /onda.
# /onda/onda.conf è un segnaposto di dimensione fissa (CONF_SIZE byte) che Onda sovrascrive sul posto quando
# qualcuno scarica l'immagine: indirizzo di Onda e chiave pubblica degli aggiornamenti (vedi iso-config.py).
set -eu
DEB=${1:?pacchetto .deb di Onda Player}
OUT=${2:?ISO da creare}
HERE=$(cd "$(dirname "$0")" && pwd)
DEBIAN_CD=${DEBIAN_CD:-https://cdimage.debian.org/debian-cd/current/amd64/iso-cd}
CONF_SIZE=16384
MARKER='# onda-iso-config 1 ONDA-ISO-CONFIG-PLACEHOLDER-5d8e2a71c4b9'
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

if [ -z "${NETINST:-}" ]; then
  curl -fsSL "$DEBIAN_CD/SHA256SUMS" -o "$WORK/SHA256SUMS"
  name=$(grep -o 'debian-[0-9.]*-amd64-netinst\.iso' "$WORK/SHA256SUMS" | head -n1)
  [ -n "$name" ] || { echo "ISO netinst non trovata in $DEBIAN_CD" >&2; exit 1; }
  echo "Scarico $name"
  curl -fsSL "$DEBIAN_CD/$name" -o "$WORK/$name"
  (cd "$WORK" && grep " $name\$" SHA256SUMS | sha256sum -c -)
  NETINST=$WORK/$name
fi

mkdir -p "$WORK/onda"
cp -r "$HERE/onda/." "$WORK/onda/"
cp "$DEB" "$WORK/onda/onda-player.deb"
# segnaposto: la riga col marcatore e poi spazi, fino a CONF_SIZE byte esatti
printf '%s\n' "$MARKER" > "$WORK/onda/onda.conf"
pad=$((CONF_SIZE - ${#MARKER} - 2))
head -c "$pad" /dev/zero | tr '\0' ' ' >> "$WORK/onda/onda.conf"
printf '\n' >> "$WORK/onda/onda.conf"
[ "$(wc -c < "$WORK/onda/onda.conf")" -eq "$CONF_SIZE" ]

rm -f "$OUT"
xorriso -indev "$NETINST" -outdev "$OUT" -boot_image any replay \
  -map "$HERE/preseed.cfg" /preseed.cfg \
  -map "$HERE/boot/isolinux.cfg" /isolinux/isolinux.cfg \
  -map "$HERE/boot/grub.cfg" /boot/grub/grub.cfg \
  -map "$WORK/onda" /onda --
echo "Creata $OUT ($(wc -c < "$OUT") byte)"
