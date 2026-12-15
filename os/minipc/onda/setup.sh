#!/bin/sh
# Onda: ultimo passo dell'installazione automatica (preseed/late_command, nell'ambiente dell'installatore).
# Installa Onda Player dal supporto, scrive l'indirizzo di Onda e la chiave degli aggiornamenti (onda.conf, scritto
# da Onda quando si scarica l'immagine), prepara la sessione chiosco, il firewall e gli aggiornamenti di sicurezza.
# Registro: /var/log/onda-setup.log sul mini PC.
S=/cdrom/onda
T=/target
mkdir -p $T/var/log
exec >>$T/var/log/onda-setup.log 2>&1
set -x
echo "Onda: preparazione del mini PC, $(date)"

# ---------------------------------------------------------------- indirizzo di Onda e chiave degli aggiornamenti
mkdir -p $T/etc/onda-player $T/var/lib/onda-player/update
chmod 1777 $T/var/lib/onda-player/update
url=$(sed -n 's/^onda_url=\([^ ]*\) *$/\1/p' $S/onda.conf | head -n1)
case "$url" in
  http://*|https://*)
    printf '{"onda_url": "%s"}\n' "$url" > $T/etc/onda-player/onda.json ;;
  *) echo "Immagine senza indirizzo di Onda: il player lo chiederà sullo schermo" ;;
esac
if grep -q 'BEGIN PUBLIC KEY' $S/onda.conf; then
  sed -n '/-----BEGIN PUBLIC KEY-----/,/-----END PUBLIC KEY-----/p' $S/onda.conf > $T/etc/onda-player/update.pem
fi
chmod 644 $T/etc/onda-player/* 2>/dev/null

# apt nell'installazione: tempi massimi e nuovi tentativi (uno scaricamento fermo non deve bloccare tutto), solo IPv4
# (molte reti non hanno IPv6 funzionante)
APT="timeout 1800 apt-get -y -q -o Acquire::http::Timeout=30 -o Acquire::Retries=5 -o Acquire::ForceIPv4=true"
# La chiavetta è ancora tra le sorgenti di apt: per i pacchetti che sono anche lì apt chiederebbe di "inserire il
# disco" e aspetterebbe un INVIO per sempre. La tolgo, e apt non legge mai dalla tastiera.
for f in $T/etc/apt/sources.list $T/etc/apt/sources.list.d/*.list; do
  [ -f "$f" ] && sed -i 's/^deb cdrom:/# deb cdrom:/' "$f"
done
in-target sh -c "$APT update </dev/null" || echo "apt update non riuscito"

# ---------------------------------------------------------------- Onda Player, o Onda Player Web senza AVX
# Di serie Onda Player, su tutte le CPU (anche senza AVX: provato il 15 dicembre 2026 su Westmere e in VM Nehalem).
# Onda Player Web in Firefox solo se chiesto all'avvio della chiavetta (parametro onda.mode=web).
if grep -qw onda.mode=web /proc/cmdline; then MODE=web; else MODE=player; fi
printf 'MODE=%s\nURL=%s\n' "$MODE" "$url" > $T/etc/onda-kiosk.conf
echo "Modalità: $MODE"
if [ "$MODE" = web ]; then
  in-target sh -c "DEBIAN_FRONTEND=noninteractive $APT install --no-install-recommends firefox-esr </dev/null" || exit 1
  for d in $T/etc/firefox/policies $T/etc/firefox-esr/policies; do install -d -m 755 $d; cp $S/kiosk/policies.json $d/; done
  install -d -m 755 $T/usr/share/onda
  cp $S/kiosk/start.html $T/usr/share/onda/start.html
else
cp $S/onda-player.deb $T/tmp/onda-player.deb
in-target sh -c "DEBIAN_FRONTEND=noninteractive $APT install --no-install-recommends /tmp/onda-player.deb </dev/null" || exit 1
rm -f $T/tmp/onda-player.deb
fi

# aggiornatore del player (come lo scrive il pacchetto .deb scaricato da Onda)
cat > $T/etc/systemd/system/onda-player-update.service <<'UNIT'
[Unit]
Description=Onda Player - installa l'aggiornamento firmato da Onda
[Service]
Type=oneshot
ExecStart=/bin/sh /usr/lib/onda-player/resources/updater/onda-update.sh
UNIT
cat > $T/etc/systemd/system/onda-player-update.path <<'UNIT'
[Unit]
Description=Onda Player - attende un aggiornamento da installare
[Path]
PathExists=/var/lib/onda-player/update/manifest.json
[Install]
WantedBy=multi-user.target
UNIT
[ "$MODE" = player ] && in-target systemctl enable onda-player-update.path

# ---------------------------------------------------------------- sessione chiosco
K=$S/kiosk
install -d -m 755 $T/etc/systemd/system/getty@tty1.service.d $T/etc/X11/xorg.conf.d
cp $K/autologin.conf $T/etc/systemd/system/getty@tty1.service.d/autologin.conf
cp $K/10-onda.conf $T/etc/X11/xorg.conf.d/10-onda.conf
install -d -m 755 $T/home/onda/.config/openbox
cp $K/profile $T/home/onda/.bash_profile
cp $K/xinitrc $T/home/onda/.xinitrc
cp $K/openbox-rc.xml $T/home/onda/.config/openbox/rc.xml
in-target chown -R onda:onda /home/onda
# niente sudo né password: il mini PC si amministra da Onda (e, se serve, si reinstalla)
in-target gpasswd -d onda sudo || true
in-target passwd -l onda
in-target sh -c "SUDO_FORCE_REMOVE=yes DEBIAN_FRONTEND=noninteractive $APT purge sudo </dev/null" || true
# mai in sospensione
in-target systemctl mask sleep.target suspend.target hibernate.target hybrid-sleep.target

# nome del mini PC riconoscibile nella rete: onda-<ultime 6 cifre del MAC>
mac=$(cat /sys/class/net/e*/address 2>/dev/null | head -n1 | tr -d ':')
if [ -n "$mac" ]; then
  name="onda-$(echo "$mac" | tail -c 7)"
  echo "$name" > $T/etc/hostname
  sed -i "s/onda-player/$name/g" $T/etc/hosts
fi

# rete: NetworkManager gestisce tutte le porte (anche quelle non usate durante l'installazione)
cat > $T/etc/network/interfaces <<'NET'
# Onda: le interfacce le gestisce NetworkManager
auto lo
iface lo inet loopback
NET

# ---------------------------------------------------------------- firewall, aggiornamenti, avvio
cp $K/nftables.conf $T/etc/nftables.conf
in-target systemctl enable nftables
cp $K/20auto-upgrades $T/etc/apt/apt.conf.d/20auto-upgrades
cp $K/52onda-upgrades $T/etc/apt/apt.conf.d/52onda-upgrades
install -d -m 755 $T/etc/systemd/journald.conf.d
cp $K/journald.conf $T/etc/systemd/journald.conf.d/onda.conf
sed -i -e 's/^GRUB_TIMEOUT=.*/GRUB_TIMEOUT=1/' \
       -e 's/^GRUB_CMDLINE_LINUX_DEFAULT=.*/GRUB_CMDLINE_LINUX_DEFAULT="quiet loglevel=3 consoleblank=0"/' \
       $T/etc/default/grub
in-target update-grub
echo "Onda: preparazione finita, $(date)"
