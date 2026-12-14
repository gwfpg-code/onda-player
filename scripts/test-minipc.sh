#!/bin/sh
# Onda: prova dell'immagine per i mini PC in una macchina virtuale UEFI (QEMU con KVM, sui runner di GitHub).
#
#   [CPU=Nehalem] sh scripts/test-minipc.sh <immagine.iso> <cartella dei risultati>
#
# Con CPU=host (di serie) la VM ha AVX e il mini PC usa Onda Player; con una CPU senza AVX (Nehalem, come i
# Celeron J3455/J4125) usa il client web di Onda in Firefox.
# 1. scrive nell'immagine l'indirizzo di un finto Onda (10.0.2.2:8765 = questa macchina vista dalla VM) e una chiave;
# 2. installa: menu di avvio con INVIO, installazione automatica (serve Internet), spegnimento;
# 3. controlla il disco installato (registro di setup, configurazione del player, utente, firewall);
# 4. avvia il mini PC virtuale e aspetta che Onda Player chiami il finto Onda (POST /api/player/hello).
# Nella cartella dei risultati: schermate PNG, registro dell'installazione, richieste ricevute.
set -eu
CPU=${CPU:-host}
if [ "$CPU" = host ]; then MODE=player; else MODE=web; fi
ISO_SRC=${1:?immagine}
OUT=${2:?cartella}
HERE=$(cd "$(dirname "$0")/.." && pwd)
mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd)
W=$(mktemp -d)
QPID=""
SPID=""
cleanup() {
  [ -n "$QPID" ] && kill "$QPID" 2>/dev/null || true
  [ -n "$SPID" ] && kill "$SPID" 2>/dev/null || true
  sudo qemu-nbd -d /dev/nbd0 >/dev/null 2>&1 || true
}
trap cleanup EXIT
CODE=/usr/share/OVMF/OVMF_CODE_4M.fd
cp /usr/share/OVMF/OVMF_VARS_4M.fd "$W/vars.fd"

cp "$ISO_SRC" "$W/onda.iso"
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out "$W/key.pem" 2>/dev/null
openssl pkey -in "$W/key.pem" -pubout -out "$W/pub.pem"
python3 "$HERE/os/minipc/iso-config.py" "$W/onda.iso" http://10.0.2.2:8765 "$W/pub.pem"
qemu-img create -q -f qcow2 "$W/disk.qcow2" 24G

mon() { printf '%s\n' "$1" | socat - "UNIX-CONNECT:$W/mon.sock" >/dev/null 2>&1 || true; }
shot() { mon "screendump $OUT/$1.png -f png"; }
# scrive un comando nella VM, tasto per tasto (lettere minuscole, cifre, spazio e / - . _ > |)
type_cmd() {
  printf '%s' "$1" | fold -w1 | while IFS= read -r c; do
    case "$c" in
      " "|"") k=spc ;; /) k=slash ;; -) k=minus ;; .) k=dot ;; _) k=shift-minus ;; ">") k=shift-dot ;;
      "|") k=shift-backslash ;; *) k=$c ;;
    esac
    mon "sendkey $k"
  done
  mon "sendkey ret"
}
vm() {
  qemu-system-x86_64 -enable-kvm -cpu $CPU -machine q35 -m 4096 -smp 2 \
    -drive if=pflash,format=raw,readonly=on,file=$CODE -drive if=pflash,format=raw,file="$W/vars.fd" \
    -drive file="$W/disk.qcow2",if=virtio,format=qcow2 \
    -nic user,model=virtio-net-pci -vga std -display none \
    -monitor unix:"$W/mon.sock",server,nowait "$@" &
  QPID=$!
}

STUCK=0
# ---------------------------------------------------------------- 1. installazione
echo "== Installazione"
vm -cdrom "$W/onda.iso" -no-reboot
for t in 10 14 18 22 26; do sleep 4; [ "$t" = 14 ] && shot 01-menu; mon "sendkey ret"; done
start=$(date +%s)
while kill -0 "$QPID" 2>/dev/null; do
  el=$(( $(date +%s) - start ))
  [ $((el % 120)) -lt 10 ] && shot "02-installazione"
  if [ "$el" -gt 2400 ]; then
    shot 02-bloccata; echo "Installazione non finita in 40 minuti"; STUCK=1
    mon "sendkey alt-f4"; sleep 2; shot 02-syslog
    mon "sendkey alt-f2"; sleep 2; mon "sendkey ret"; sleep 2
    type_cmd "tail -n 45 /target/var/log/onda-setup.log"; sleep 2; shot 02-setup-log
    type_cmd "ps | tail -n 45"; sleep 2; shot 02-processi
    kill "$QPID"; sleep 3; break
  fi
  sleep 10
done
wait "$QPID" || true
QPID=""
echo "Installazione finita in $(( $(date +%s) - start )) secondi"

# ---------------------------------------------------------------- 2. disco installato
echo "== Disco installato"
sudo modprobe nbd max_part=8
sudo qemu-nbd -r -c /dev/nbd0 "$W/disk.qcow2"
sleep 2
sudo mkdir -p "$W/root"
root=$(lsblk -lnpo NAME,FSTYPE /dev/nbd0 | awk '$2=="ext4"{print $1; exit}')
sudo mount -o ro,noload "$root" "$W/root"
R=$W/root
sudo cat "$R/var/log/onda-setup.log" > "$OUT/onda-setup.log" || true
if [ "$STUCK" = 1 ]; then
  echo "--- registro di setup (fine)"; tail -n 80 "$OUT/onda-setup.log"
  sudo sh -c "ps -ef >/dev/null; ls -la $R/var/log/installer $R/tmp" || true
  exit 1
fi
fail=0
check() { if sudo sh -c "$2"; then echo "ok   $1"; else echo "NO   $1"; fail=1; fi; }
check "modalità $MODE" "grep -q '^MODE=$MODE\$' $R/etc/onda-kiosk.conf"
check "indirizzo per la sessione" "grep -q '^URL=http://10.0.2.2:8765\$' $R/etc/onda-kiosk.conf"
if [ "$MODE" = player ]; then
  check "player installato" "test -x $R/usr/lib/onda-player/onda-player"
  check "indirizzo di Onda" "grep -q '\"onda_url\": \"http://10.0.2.2:8765\"' $R/etc/onda-player/onda.json"
  check "chiave degli aggiornamenti" "cmp -s $R/etc/onda-player/update.pem $W/pub.pem"
  check "aggiornatore attivo" "test -L $R/etc/systemd/system/multi-user.target.wants/onda-player-update.path"
else
  check "Firefox installato" "test -x $R/usr/bin/firefox-esr"
  check "regole di Firefox" "test -f $R/etc/firefox/policies/policies.json"
  check "niente player" "! test -e $R/usr/lib/onda-player/onda-player"
fi
check "accesso automatico" "grep -q 'autologin onda' $R/etc/systemd/system/getty@tty1.service.d/autologin.conf"
check "sessione chiosco" "test -f $R/home/onda/.xinitrc && test -f $R/home/onda/.bash_profile"
check "password bloccata" "grep -q '^onda:!' $R/etc/shadow"
check "niente sudo" "! test -e $R/usr/bin/sudo"
check "firewall" "test -L $R/etc/systemd/system/sysinit.target.wants/nftables.service || test -L $R/etc/systemd/system/multi-user.target.wants/nftables.service"
check "aggiornamenti automatici" "grep -q 'Unattended-Upgrade \"1\"' $R/etc/apt/apt.conf.d/20auto-upgrades"
check "nome onda-…" "grep -q '^onda-' $R/etc/hostname"
check "setup finito" "grep -q 'preparazione finita' $R/var/log/onda-setup.log"
sudo umount "$W/root"
sudo qemu-nbd -d /dev/nbd0 >/dev/null
[ "$fail" = 0 ] || { echo "Controlli del disco non superati"; tail -n 60 "$OUT/onda-setup.log"; exit 1; }

# ---------------------------------------------------------------- 3. primo avvio
echo "== Primo avvio"
python3 "$HERE/scripts/fake-onda.py" 8765 "$OUT/richieste.log" &
SPID=$!
vm
start=$(date +%s)
if [ "$MODE" = player ]; then want='POST /api/player/hello'; else want='GET /play/'; fi
until grep -q "$want" "$OUT/richieste.log" 2>/dev/null; do
  if [ $(( $(date +%s) - start )) -gt 480 ]; then
    shot 03-primo-avvio; echo "Il mini PC ($MODE) non ha chiamato Onda in 8 minuti"; exit 1
  fi
  sleep 5
done
echo "Il mini PC ($MODE) ha chiamato Onda dopo $(( $(date +%s) - start )) secondi dall'accensione"
sleep 25
shot 03-primo-avvio
cat "$OUT/richieste.log"
echo "Prova dell'immagine superata"
