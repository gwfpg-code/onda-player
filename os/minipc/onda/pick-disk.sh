#!/bin/sh
# Onda: sceglie il disco su cui installare (partman/early_command, nell'ambiente dell'installatore).
# Il primo disco interno: mai quello da cui parte l'installazione, mai uno rimovibile; NVMe prima di SATA.
src=$(sed -n 's#^\(/dev/[^ ]*\) /cdrom .*#\1#p' /proc/mounts | head -n1)
pick=""
for pass in nvme other; do
  for d in $(list-devices disk); do
    case "$src" in "$d"*) continue ;; esac
    n=${d#/dev/}
    [ "$(cat "/sys/block/$n/removable" 2>/dev/null)" = 1 ] && continue
    case "$pass:$n" in nvme:nvme*) ;; nvme:*) continue ;; esac
    pick=$d
    break 2
  done
done
if [ -z "$pick" ]; then
  logger -t onda "Nessun disco interno trovato (supporto: $src)"
  exit 0
fi
logger -t onda "Installo su $pick (supporto: $src)"
debconf-set partman-auto/disk "$pick"
debconf-set grub-installer/bootdev "$pick"
