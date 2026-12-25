# Onda Player

Fork di [Xibo Player](https://github.com/xibosignage/electron-player) (Electron, Windows e Linux) con il marchio Onda.
Licenza: **AGPLv3**, come l'originale. Chi riceve il player (i clienti) ha diritto al codice sorgente: questo
repository pubblico, o una copia su richiesta, soddisfa l'obbligo. Le note di copyright di Xibo nei sorgenti restano.

## Differenze rispetto a Xibo Player

| Cosa | Dove |
|---|---|
| Nome, icone, titolo della finestra, schermata di configurazione | `package.json`, `resources/`, `src/renderer/index.html` |
| Schermata di attesa senza logo Xibo, personalizzabile per cliente | `src/main/onda/onda.ts`, `src/main/express.ts`, `src/renderer/src/renderer.ts` |
| Scelta del monitor | `src/main/onda/onda.ts`, `src/main/index.ts` |
| Avvio automatico, finestra, primo piano, riavvio del computer se si blocca | `src/main/onda/provision.ts`, `src/main/common/watchdog.ts`, `src/main/index.ts`, `src/renderer/src/onda/OndaScreen.ts` |
| Orari di accensione: spegnimento del monitor fuori orario | `src/main/onda/hours.ts`, `src/main/onda/power.ts`, `src/main/onda/provision.ts`, `snap/snapcraft.yaml` |
| Server locale (porta 9696) solo su `127.0.0.1` e `::1`, non raggiungibile dalla LAN | `src/main/express.ts` |
| Eventi e reazioni: collegamento con Onda (WebSocket), esecutore delle reazioni, webhook locale | `src/main/onda/events.ts`, `src/main/onda/onda-reactions.js`, `src/main/onda/localwebhook.ts` |
| Installer: MSI "Onda Player" con UpgradeCode proprio e proprietà `ONDA_URL`, .deb, snap `onda-player` | `installer/windows/`, `forge.config.cjs`, `snap/` |
| Controllo remoto (VNC) da Onda Admin: TightVNC su Windows, x11vnc su Linux, solo su 127.0.0.1, collegamento in uscita verso Onda | `src/main/onda/remote.ts`, `forge.config.cjs`, `.github/workflows/onda-build.yml`, `snap/` |
| Scanner di codici a barre USB e scheda prodotto dal catalogo in cache (incrementale, impostazioni dello scanner da Onda) | `src/main/onda/scanner.ts`, `src/main/onda/catalog.ts`, `src/main/onda/onda-scanner.js` (copia di Onda), `src/main/express.ts` |
| Schermo touch: pagine web da navigare dallo schermo, conto alla rovescia e ritorno ai contenuti | `src/main/onda/touch.ts`, `src/main/onda/onda-touch.js` (copia di Onda), `test/onda/touch-harness.cjs`, `scripts/test-touch.sh` |
| Server della coda della sede (porta 9710): il programma (privato, onda-coda) lo manda Onda solo al player scelto; il player controlla l'impronta, lo avvia come processo figlio (utilityProcess, Node di Electron con node:sqlite), lo riavvia, riparte senza rete; firewall 9710 solo dalla rete locale | `src/main/onda/queue.ts`, `src/main/onda/provision.ts`, `installer/updater/onda-update.ps1`, `installer/updater/onda-kiosk.ps1`, `os/minipc/onda/kiosk/nftables.conf` |
| Pagine web esterne nei contenuti isolate: webSecurity acceso, CORS del server interno solo per le pagine del player, richieste dei siti esterni verso il server interno, le porte locali e (da un sito pubblico) la rete della sede bloccate | `src/main/onda/webguard.ts`, `src/main/express.ts`, `src/main/index.ts` |
| Audio dei contenuti abbassato durante le chiamate della coda (messaggio dal monitor di sala, al massimo 20 s) | `src/renderer/src/onda/duck.ts` |
| Build su GitHub senza firma | `.github/workflows/onda-build.yml` (tolti i workflow di Xibo) |

## Provisioning da Onda

Il player non configurato mostra il logo Onda animato e un **codice di 6 caratteri**: si inserisce in Onda Admin o nel
Onda Console (Schermi › Aggiungi schermo › Onda Player) insieme a sede, nome, formato, monitor, schermata di attesa e PIN.
Il player riceve indirizzo e chiave del motore, si registra e Onda lo abbina e lo autorizza da solo.

- **Indirizzo di Onda:** gli installer scaricati da Onda (Onda Admin › Onda Player, o "Aggiungi schermo" in Onda Console)
  ce l'hanno già dentro e il player non lo chiede (dalla versione 4.0.13-onda.13). Onda lo scrive:
  - nel .msi come proprietà `ONDA_URL`, che il pacchetto copia nel registro (`HKLM\SOFTWARE\Onda\Onda Player` ›
    `OndaUrl`); a mano: `msiexec /i onda-player.msi ONDA_URL=http://192.168.1.10:8080`;
  - nel .deb come script `postinst`, che scrive `/etc/onda-player/onda.json` (tolto con `apt purge`).

  Al primo avvio il player lo copia nel suo `onda.json`, così resta anche dopo un aggiornamento con l'installer di
  GitHub. In ordine vale: variabile d'ambiente `ONDA_URL`, `onda.json` nella cartella dati, installer. Senza nessuno dei
  tre il player lo chiede (es. `http://192.168.1.10:8080`).
- **Identità del dispositivo:** chiave hardware + un segreto generato al primo avvio (`onda/identity.json`). Il codice da
  solo non basta a farsi mandare la configurazione.
- **Sincronizzazione:** ogni 5 minuti il player richiama Onda e applica monitor, schermata di attesa, PIN e orari di accensione cambiati da Onda Console.
- **Configurazione manuale** (indirizzo e chiave del CMS, come in Xibo): pulsante in basso nella schermata del codice.
- Codice: `src/main/onda/provision.ts`, `src/renderer/src/onda/OndaScreen.ts`. API di Onda: `POST /api/player/hello`,
  `GET /api/player/splash` (dalla onda.7 chiave hardware e segreto negli header `X-Onda-Hardware-Key` e
  `X-Onda-Secret`, non più nell'indirizzo: lì il segreto finiva nei log di accesso di Onda).

## Eventi e reazioni

Con la funzione Eventi attiva per il cliente, il player apre una WebSocket verso Onda (`<onda>/api/player/ws`,
protocollo `onda-ws-1`, descritto in `backend/app/events/devices.py` di Onda): nessuna porta aperta sul dispositivo.
Si presenta con chiave hardware e segreto, come per il provisioning, riceve il pacchetto regole del suo schermo
(`onda-rules-1`, aggiornato entro 30 secondi da ogni modifica) e gli eventi che lo riguardano.

- **Decisione:** `src/main/onda/onda-reactions.js`, copia **identica** di `backend/app/static/js/onda-reactions.js` di
  Onda (lo stesso codice dell'anteprima di Onda Console). Quando cambia in Onda va ricopiato qui.
- **Tutto schermo:** il layout del loop pubblicato da Onda contiene una zona trasparente sopra il loop, il cassetto
  con i contenuti delle reazioni e un'azione per contenuto con un codice trigger (`onda-r<regola>-<n>`). Il player
  attiva i codici in sequenza, come `POST /trigger` ma dall'interno: il contenuto compare a tutto schermo e il loop
  riprende da dove era.
- **Registro:** il player riferisce l'esito (eseguito, pausa, ignorato, scartato) e l'inizio e la fine della reazione:
  in Onda › Eventi › Registro l'esecutore risulta "Onda Player", e Onda manda `reaction.started` / `reaction.ended`
  alle destinazioni.
- **Collegamento:** ping ogni 30 secondi, nuovo tentativo con attese crescenti (da 2 a 60 secondi). Registro del
  player: righe `[ONDA] Eventi: …`.
- **Fine della reazione:** allo scadere della durata, con "Annulla" o quando un'altra la sostituisce, se il contenuto
  è ancora in corso il player attiva `onda-stop`: un contenuto vuoto di 1 secondo nel cassetto prende il suo posto e
  torna il loop. "Ricomincia" fa prima lo stop e poi riparte dal primo contenuto (il renderer ignora un contenuto del
  cassetto già in coda). Serve il layout pubblicato da Onda 0.18.0 o successiva.
- **PIP:** la regola sceglie la posizione (angoli, terzo inferiore, metà destra o sinistra); il layout del loop ha
  una zona trasparente per ogni posizione usata, con il suo codice di stop (`onda-stop-<posizione>`, nel pacchetto
  come `stop_trigger`). Il loop continua sotto.
- **Contenuto obbligatorio della Direzione:** Onda manda nel pacchetto i widget del loop e quelli obbligatori
  (`loop.mandatory_widgets`); il renderer segnala ogni `widgetStart`/`widgetEnd` al processo principale (IPC
  `onda-widget`). Mentre è in onda un contenuto obbligatorio, una reazione senza "Può interrompere i contenuti
  obbligatori" resta in attesa (nel registro "In attesa") e parte quando nel loop arriva un contenuto non obbligatorio
  ("Eseguito"), o viene scartata dopo 5 minuti: con un loop fatto solo di contenuti obbligatori non parte mai. Una reazione già in corso non viene chiusa se sotto parte un contenuto obbligatorio.
- **Tempi (dalla 4.0.13-onda.20):** per ogni reazione partita da un evento il player misura il tempo dalla ricezione
  dell'evento all'attivazione del codice trigger e alla partenza del contenuto sullo schermo (`widgetStart` del widget
  del cassetto, che Onda manda nel pacchetto come `loop.reaction_widgets`), più l'andata e ritorno dell'ultimo ping
  (`{"type": "ping", "t"}`, Onda ripete `t` nel pong). Li manda a Onda con `{"type": "timing", …}`; se il contenuto non
  parte entro 15 secondi lo riferisce come non visibile. Onda mostra totale e scomposizione nel registro eventi e i
  tempi della settimana in cima al registro. Non si misurano le reazioni partite dopo un'attesa voluta (contenuto
  obbligatorio della Direzione) né quelle annullate prima di comparire. Registro: `[ONDA] Reazione visibile dopo …`.
  Dalla 4.0.13-onda.21 vale anche il widget del cassetto del pacchetto precedente: a ogni pubblicazione del loop i
  widget cambiano numero e per un po' il renderer può suonare il layout vecchio (o già il nuovo con il pacchetto
  vecchio); prima la misura non riconosceva il contenuto e si perdeva in silenzio. Se la reazione arriva alla sua fine
  senza che il contenuto sia partito, il player lo riferisce come non visibile invece di tacere.
- **Senza rete:** l'ultimo pacchetto regole resta in `onda/rules.json` e vale anche se all'avvio Onda non risponde;
  esiti e reazioni restano in coda (fino a 500) e partono quando il collegamento torna.
- **Limiti:** il contenuto obbligatorio della Direzione non è ancora riconosciuto.

### Webhook locale (rete della sede)

Per sensori, pulsanti e regia in sede, che devono reagire subito anche senza Internet. **Spento di default**: si accende
nella scheda dello schermo in Onda (Onda Player › Webhook locale nella rete della sede, porta predefinita **9697**) e
il player lo riceve entro 30 secondi con il pacchetto regole (`local_webhook`).

```
POST http://<indirizzo del player>:9697/api/events/v1/<id della fonte>
Authorization: Bearer <token della fonte>
{"id": "evt-0001", "type": "button.pressed", "data": {"pulsante": 1}}
```

- Stesso corpo e stesso token del webhook di Onda; risposte: 202 accettato (con l'esito della reazione), 200 doppione,
  400 dati non validi, 401 fonte o token sbagliati, 403 fonte revocata / indirizzo non ammesso / tipo non ammesso /
  altro schermo, 413 oltre 4 KB, 429 troppe richieste.
- Accetta solo gli **indirizzi ammessi** dalla fonte (Onda › Eventi › Fonti: IP o reti come `192.168.1.0/24`); lista
  vuota = nessuno. Le fonti con **firma HMAC** non sono accettate: il player conosce solo l'impronta del token.
- La reazione parte subito con le regole in memoria; poi il player la riferisce a Onda (`local_event`): nel registro
  l'evento risulta "rete locale", con l'esecutore "Onda Player"; le regole "solo uscita" le esegue Onda.
- Il server interno della porta 9696 (`/trigger`) resta solo su localhost.
- **Windows:** il firewall blocca le connessioni in entrata. Una volta, da un prompt come amministratore:
  `netsh advfirewall firewall add rule name="Onda Player - webhook locale" dir=in action=allow protocol=TCP localport=9697 profile=private,domain`
  (con un'altra porta cambia `localport`). Su Linux serve solo se il firewall è attivo (`ufw allow 9697/tcp`).

## Aggiornamento automatico

Dalla versione 4.0.13-onda.14, il player installato con un installer scaricato da Onda si aggiorna da solo. Le regole
su quando farlo stanno in Onda: Onda Admin › Impostazioni › Onda Player, poi per cliente e per schermo. Il player non ha i
permessi per installare, quindi il lavoro si divide così:

1. Nell'`hello` il player dice di avere l'aggiornatore (capacità `auto_update`, presente se c'è la chiave pubblica di
   Onda). Quando è il momento, Onda risponde con `config.update`: versione, impronta, manifesto e firma RSA SHA-256.
2. Il player scarica il pacchetto da `GET /api/player/update/file` (identità negli header), ne controlla l'impronta e
   lo lascia nella cartella di attesa con `manifest.sig`. Per ultimo scrive `manifest.json`
   (`src/main/onda/updater.ts`).
3. L'aggiornatore gira come amministratore (`installer/updater/`, copiato in `resources/updater/`). Copia i file in
   una sua cartella e verifica firma, scadenza e impronta. Poi installa e scrive `status.json`, che il player
   riferisce a Onda.
   - **Windows:** attività pianificata `Onda Player\Aggiornamento`, eseguita come SYSTEM ogni 2 minuti
     (`onda-update.ps1`). La cartella di attesa è `%ProgramData%\Onda Player\update` e la chiave sta in
     `HKLM\SOFTWARE\Onda\Onda Player` › `UpdateKey`. Chiude il player, esegue `msiexec /qn` e lo riavvia nella
     sessione dell'utente che lo stava usando, anche se è bloccata o disconnessa (proprietario di `onda-player.exe`,
     se no di `explorer.exe`; dalla 4.0.13-onda.17). Registro: `C:\Windows\Temp` (o `SystemTemp`) › `onda-player-update.log`.
   - **Linux:** unità systemd `onda-player-update.path` e `.service` di root (`onda-update.sh`). La cartella di
     attesa è `/var/lib/onda-player/update` e la chiave sta in `/etc/onda-player/update.pem`. Installa con
     `apt-get install` e il player si riavvia da solo. Registro: `/var/log/onda-player-update.log`.

La cartella di attesa è scrivibile da tutti, quindi conta solo la firma: senza la chiave di Onda non si installa
nulla. Attività, unità e chiave le crea solo l'installer personalizzato da Onda (proprietà MSI `ONDA_UPDATE_KEY`,
`postinst` del .deb); un installer preso da GitHub non ha l'aggiornatore.

## Avvio, finestra e blocchi

Si cambiano sul player (muovi il mouse › barra in alto › **Impostazioni**, con il PIN se impostato) oppure nella
scheda dello schermo in Onda (Onda Player › Avvio e finestra). Vince la modifica più recente
(`player_opts.updated_at` in `onda.json` e in Onda). Dal player valgono subito. Da Onda il player le prende a ogni
contatto (`hello`): all'avvio, ogni 5 minuti e, se è collegato agli eventi, subito dopo il salvataggio, perché Onda
gli manda `{"type": "config"}` sul collegamento eventi (dalla versione 4.0.13-onda.12). La scheda dice se le ultime
impostazioni salvate sono già arrivate.

| Impostazione | Predefinita | Cosa fa |
|---|---|---|
| Avvio automatico | sì | Windows: voce "Run" dell'utente (`setLoginItemSettings`); Linux: `~/.config/autostart/onda-player.desktop`. Il player dice a Onda se è davvero registrato (su Windows anche se è stato disattivato in Gestione attività › App di avvio) |
| Finestra | schermo intero | "Finestra ridimensionabile" per le prove: 60% del monitor, si sposta trascinando la barra in alto |
| Sempre in primo piano | sì | A schermo intero le altre app non coprono il player (livello `screen-saver`); in finestra è spento |
| Riavvio del computer | sì | Vedi sotto |

**Se il player si blocca** (renderer in crash o fermo per 30 secondi): si riavvia da solo. Se non parte a suonare
entro 60 secondi ricarica la pagina, e dopo 3 tentativi si riavvia. Oltre 5 riavvii in 10 minuti riavvia il computer
(`shutdown /r /t 30` su Windows, `systemctl reboot` su Linux), al massimo una volta all'ora; con l'impostazione spenta,
o nell'ora successiva a un riavvio, aspetta e riprova. Riavvii recenti e ultimo riavvio del computer compaiono nella
scheda dello schermo in Onda.

## PIN

Se al provisioning è stato impostato un PIN, servono per: aprire la configurazione, chiudere il player (pulsante **Chiudi**
nella barra che compare muovendo il mouse) e passare alla configurazione manuale. Alt+F4 non chiude il player; lo spegnimento
del sistema sì. Il player conserva solo l'hash del PIN. Il blocco completo del dispositivo (nessun desktop dietro) arriverà
con l'immagine Onda per i mini PC.

## Schermate di attesa

Scelta in Onda Console: **logo Onda animato**, **logo del cliente** o **schermo nero**. Vale mentre il player aspetta
l'autorizzazione e quando non c'è nulla in onda: con il player gestito da Onda il layout predefinito del motore
(quello con il logo Xibo) non viene mai mostrato.

## Orari di accensione

Gli orari della sede (settimana con una fascia per giorno e giorni di chiusura, nel fuso della sede) arrivano con la
configurazione di Onda (`config.hours` di `/api/player/hello`) e restano in `onda.json`: valgono anche senza rete.
Ogni 30 secondi il player controlla l'orario (`src/main/onda/hours.ts`, stesse regole di Onda: fascia oltre la
mezzanotte, `on == off` sempre acceso):

- **fuori orario:** toglie il blocco del risparmio energetico (`powerSaveBlocker`) e spegne il monitor; ogni 10 minuti
  lo rispegne se qualcuno l'ha riacceso;
- **alla riaccensione:** riaccende il monitor e rimette il blocco.

| Sistema | Metodo (`src/main/onda/power.ts`) |
|---|---|
| Windows | `SC_MONITORPOWER` con `PostMessage` (PowerShell); per riaccendere anche un piccolo movimento del mouse |
| Linux X11 | `xset dpms force off` / `on` (nello snap c'è `x11-xserver-utils`; con il .deb serve `xset` installato) |
| Linux Wayland | nessun metodo standard: lo spegnimento non viene offerto |

Il player comunica a Onda se sa spegnere il monitor (`capabilities: ["monitor_power"]`) e l'esito dell'ultimo tentativo
(`monitor`): la scheda dello schermo mostra "Monitor spento dal player" oppure "Schermo nero". In ogni caso fuori orario
Onda pubblica uno schermo nero, che resta come rete di sicurezza.

**Da provare su ogni modello di monitor:** alcuni vanno in standby e si riaccendono quando torna il segnale, molti
televisori invece mostrano "nessun segnale" e poi si spengono del tutto, senza riaccendersi da soli.

## Comandi da Onda Console: Spegni e Identifica (dalla 4.0.13-onda.27, con Onda 0.60.0)

- **Spegni / Accendi:** da Onda Console (scheda dello schermo o più schermi insieme) uno schermo si spegne a mano. Arriva
  negli orari (`config.hours.forced_off = {until}`; `until` null = finché non lo si riaccende), resta in `onda.json`
  (`forced_off`) e conta come fuori orario anche senza rete, fino a `until`. Onda manda `config` sul collegamento
  eventi, così il player rilegge subito; senza eventi si applica al contatto successivo (al massimo un minuto). Onda
  pubblica comunque lo schermo nero. Il player dichiara `power_override` (solo se sa spegnere il monitor).
- **Identifica:** nome dello schermo e sede su ogni monitor (con più monitor anche il numero), per 5-120 secondi
  (di serie 30): messaggio `identify` sul collegamento eventi oppure nella risposta all'hello (`commands`), per i
  clienti senza Eventi. Il player dichiara `identify`. La pagina è in `src/main/onda/identify.ts`.
- Prova: `sh scripts/test-hours.sh` (node, senza Electron; anche in GitHub Actions).

## Immagine per i mini PC Linux (os/minipc)

ISO d'installazione per i mini PC dedicati (decisione del 14 dicembre 2026): **Debian 13** minimale, installazione
**automatica che cancella il disco**, immagine **scaricata da Onda** con l'indirizzo di Onda e la chiave degli
aggiornamenti già dentro (Onda Admin › Onda Player e "Aggiungi schermo" di Onda Console, dalla 0.61.0).

- **Costruzione:** `sh os/minipc/build-iso.sh <onda-player.deb> <uscita.iso>` (serve xorriso). Parte dall'ISO
  netinst ufficiale di Debian (verificata con SHA256SUMS) e aggiunge `preseed.cfg`, i menu di avvio (BIOS e UEFI,
  Secure Boot compreso perché resta il caricatore firmato di Debian) e la cartella `/onda`: pacchetto .deb, script
  dell'installazione, file della sessione chiosco e il segnaposto `onda.conf`.
- **Indirizzo di Onda:** `/onda/onda.conf` è un segnaposto di 16384 byte che inizia con un marcatore; Onda lo
  sovrascrive mentre invia l'immagine (indirizzo e chiave pubblica). Formato e prova a mano: `os/minipc/iso-config.py`.
  Senza indirizzo (immagine "senza indirizzo") il player lo chiede sullo schermo.
- **Installazione:** menu della chiavetta senza attesa a tempo: parte solo scegliendo «Installa Onda Player». Disco:
  il primo interno, mai la chiavetta né un disco rimovibile, NVMe prima di SATA (`onda/pick-disk.sh`). Serve il cavo
  di rete con Internet (i pacchetti si scaricano da deb.debian.org). Poi riparte da solo.
- **Sul mini PC:** utente `onda` con accesso automatico sul primo terminale, X11 con openbox senza scorciatoie né menu,
  cursore nascosto dopo 3 secondi, nessun salvaschermo (il monitor lo comanda il player), cambio di terminale e
  Ctrl+Alt+Backspace disattivati, mai in sospensione. Il player si riavvia se si chiude. Niente password, niente sudo,
  niente SSH: si gestisce da Onda (comandi, controllo remoto con x11vnc, aggiornamenti) e, se serve, si reinstalla.
- **Rete e sicurezza:** NetworkManager su tutte le porte di rete (DHCP); firewall nftables con ingresso chiuso tranne
  il webhook locale del player (9697, spento di serie) e il server della coda (9710); aggiornamenti di sicurezza di Debian automatici con riavvio
  alle 4:30 se servono; aggiornamenti del player dall'aggiornatore firmato (come col .deb di Onda). Nome della
  macchina `onda-<ultime 6 cifre del MAC>`. Firmware Intel, AMD, Realtek e decodifica video VA-API.
- **CPU senza AVX** (Celeron N3350, J3455, J4125…): Onda Player parte anche lì. Verificato il 15 dicembre 2026: il
  .deb onda.27 avviato su una CPU senza AVX (Xeon Westmere) e l'immagine provata in VM con CPU Nehalem. Il binario di
  Electron contiene codice AVX, ma lo usa solo se la CPU lo ha (lo stesso vale per la versione Windows; il modulo
  better-sqlite3 per Windows ha istruzioni AVX/FMA solo nelle funzioni del runtime Microsoft che controllano la CPU).
  Onda Player Web in Firefox resta come scelta a mano: parametro `onda.mode=web` all'avvio della chiavetta.
- **Registro dell'installazione:** `/var/log/onda-setup.log` sul mini PC.
- **Prova automatica:** workflow "Onda Player - immagine mini PC" (`scripts/test-minipc.sh`): VM UEFI con KVM,
  installazione dal menu, controlli del disco installato, primo avvio con il player che chiama un finto Onda, su una CPU con AVX e su una senza (Onda Player Web);
  schermate nell'artefatto `minipc-risultati`. Con un tag `v*` l'ISO si allega alla release dopo la prova; a mano si può allegarla a una release esistente.
- **Da fare:** Wi-Fi impostato da Onda Console, installazione senza Internet, prova su un mini PC vero.

## PC dedicato su Windows e stato di sicurezza (dalla 4.0.13-onda.28)

**PC dedicato allo schermo** (`resources\updater\onda-kiosk.ps1`, installato con il player): da lanciare una volta
come amministratore dopo l'installazione (e, se c'è già, dopo l'abbinamento: i dati del player passano al nuovo utente
e lo schermo resta abbinato):

```
powershell -ExecutionPolicy Bypass -File "C:\Program Files\Onda\Onda Player\resources\updater\onda-kiosk.ps1"
```

- utente Windows `OndaSchermo` **senza diritti di amministratore** (`-Utente` per un altro nome), password casuale che
  nessuno conosce, **accesso automatico**: la password è un segreto LSA cifrato da Windows, mai in chiaro nel registro;
- per quell'utente **niente desktop**: al posto di Esplora risorse parte `onda-kiosk-shell.vbs`, che avvia Onda Player
  e lo riavvia se si chiude; niente Gestione attività, blocco del PC, cambio password, notifiche, gesti dai bordi
  di Windows (criterio `AllowEdgeSwipe`: i bordi servono alle gesture delle composizioni di Onda);
- schermo e PC mai in sospensione, ibernazione spenta; **Windows Update** installa e riavvia fuori dalle 7-23
  (`-OraInizio`, `-OraFine`, al massimo 18 ore);
- **firewall**: webhook locale (9697) solo dalla rete locale; tolte le regole larghe create quando qualcuno risponde
  «Consenti» alla richiesta di Windows;
- per amministrare: Ctrl+Alt+Canc › Cambia utente, Maiusc tenuto all'avvio per saltare l'accesso automatico, o il
  controllo remoto di Onda. `-Togli` riporta il PC com'era (`-EliminaUtente` toglie anche l'utente).
  Registro: `%ProgramData%\Onda Player\kiosk.log`.

Funziona su Windows 10/11 Pro e Home (non serve l'edizione Enterprise o IoT, a differenza di Shell Launcher).

**Stato di sicurezza del PC**: l'aggiornatore (SYSTEM, ogni 2 minuti) scrive una volta all'ora `security.json` nella
cartella di attesa: BitLocker del disco di sistema, Defender (protezione in tempo reale, età delle firme), firewall di
Windows, riavvio in sospeso, ultimo aggiornamento, utente dello schermo e accesso automatico, utente collegato e se è
amministratore. Il player lo manda a Onda nell'hello (solo i campi previsti); Onda lo mostra nella scheda dello schermo
(«Sicurezza del PC») e la prova generale lo controlla.

Prova automatica: workflow "Onda Player - PC dedicato su Windows" (Windows vero su GitHub, player finto): 21 controlli,
dall'utente creato al ritorno indietro con `-Togli`. BitLocker non si attiva da qui: chiede TPM e la custodia della
chiave di ripristino (da fare a mano, `manage-bde -on C:` con la chiave salvata fuori dal PC).

## Zone a comparsa delle composizioni (dalla 4.0.13-onda.33, con Onda 0.102.0)

Una composizione di Onda può avere zone «a comparsa» (ogni N minuti per M secondi, con animazione, rimpicciolendo la
principale o sovrapponendosi). Il player si dichiara a Onda con la capability `director`; solo allora Onda pubblica
anche le regioni delle zone a comparsa (sugli altri player resterebbero sempre visibili) e manda nella configurazione
(`composition`: zone con rettangolo, comportamento e z-index della regione) la descrizione delle zone. Il regista
`src/renderer/src/onda/director.ts` riconosce le regioni del layout in onda da z-index e rettangolo (anche subito
dopo una nuova pubblicazione, prima che arrivi la configurazione) e le anima con trasformazioni CSS: nessun
ridimensionamento vero dei video. Le decisioni (quando, dove) sono in `onda-director.js`, copia **identica** di
`backend/app/static/js/onda-director.js` di Onda (stesso codice di Onda Player Web). Registro: «[ONDA] Composizione: N
zone».

### Pulsantiera (con Onda 0.105.0)

Le pagine dell'app «Pulsantiera» mandano alla finestra del player `{onda: "action", action, zone, event}`. Il regista
accetta solo i messaggi dall'origine di Onda (`origin` nella configurazione `composition`), apre e chiude le zone
«aperte da un pulsante» (Panel di `onda-director.js`), aggiunge una «×» per chiuderle, le richiude dopo i minuti senza
tocchi e manda l'azione «evento» alle regole come zona tocco (`touch.zone`, IPC `onda-touch-event` → `touch.ts`).
Il renderer di Xibo mette `pointer-events: none` a tutti gli iframe: il regista lo toglie solo nelle regioni
`interactive` (Pulsantiera e zone aperte dai pulsanti).

### Gesture (con Onda 0.106.0)

La configurazione `composition` porta anche `gestures: [{gesture, action, target}]` (scorrimento da un bordo o da un
angolo verso il centro, tocco lungo e doppio tocco negli angoli). Il regista mette strisce trasparenti sopra tutto
(z-index massimo, anche sopra le pagine web delle zone) solo lungo i bordi e negli angoli usati; il riconoscimento è
`Gestures` di `onda-director.js` (lo stesso di Onda Player Web) e la gesta fa l'azione di un pulsante della
Pulsantiera. Registro: «[ONDA] Gesta swipe_tr». Su Windows `onda-kiosk.ps1` spegne i gesti dai bordi del sistema
(`AllowEdgeSwipe = 0` per l'utente dello schermo).

### «Mostra un'app nella zona», contenuti obbligatori e report (dalla 4.0.13-onda.34, con Onda 0.127.0)

- **Mostra un'app**: il pulsante manda `{action: "show", zone, url}` con `url` = `/apps/<id>/show?k=…` (firmato da
  Onda). Il regista lo accetta solo in quella forma e lo apre dall'origine di Onda (`conf.origin + url`) in un iframe
  sopra il contenuto della regione (`iframe.onda-zone-show`), finché la zona non si chiude (×, «Chiude tutte», dopo i
  minuti senza tocchi). Un altro pulsante «Mostra» sulla stessa zona aperta cambia solo l'app.
- **Contenuti obbligatori**: la configurazione `composition` porta `widgets` e `mandatory_widgets` del loop. Il
  renderer passa al regista l'inizio di ogni widget (`noteWidget`, da `widgetStart` di XLR): una zona a tempo che deve
  comparire mentre è in onda un contenuto della Direzione obbligatoria aspetta la sua fine (il prossimo widget del loop
  che parte) e la principale non fa posto, come in Onda Player Web.
- **Report**: ogni comparsa di una zona a tempo (`{zone, start, seconds}`) va al processo principale (IPC
  `onda-timed-play`, `onda/timedplays.ts`, al massimo 500 in memoria) e a Onda nell'hello (`timed_plays`); Onda la
  conta nei report di riproduzione come contenuto a tempo. Il motore non lo può sapere: le regioni nascoste girano
  comunque.

## Azioni del player e gesture al centro (dalla 4.0.13-onda.35, Onda 0.129.0)

Un pulsante della Pulsantiera o una gesta con l'azione «player» (`identify`, `settings`, `config`, `restart`, `quit`):
`Panel.act` di `onda-director.js` ritorna `player`, `director.ts` la passa al renderer (`setPlayerAction`), che fa come
la barra del player: PIN per configurazione, impostazioni e chiusura (come prima), PIN per il **riavvio** (nuovo IPC
`onda-restart`: controlla il PIN nel processo principale, poi `app.relaunch()`), nessun PIN per «Identifica».
Gesture al centro: `double_center` e `swipe_center_up|down|left|right`, senza strisce: i tocchi che arrivano al
documento nella parte centrale (`center()`, lontano dai bordi) e non su Pulsantiera, pulsanti o richiesta del PIN.
**Da provare su uno schermo touch vero.**

## Zone a giri del loop e chiusura alla fine del contenuto (dalla 4.0.13-onda.35, Onda 0.129.0)

`onda/director.ts` con `Laps` di `onda-director.js` (copia identica di Onda): una zona a tempo con `show.laps` compare
quando riparte il primo widget del loop (`conf.widgets[0]`, dagli eventi di XLR), ogni N giri, per `show.for` secondi;
con `show.end = "content"` si chiude quando un video della sua regione finisce (evento `ended` preso in cattura) o
quando la pagina di un'app di Onda nella regione manda `{onda: "ended"}` (testo scorrevole a fine giro, social a fine
giro dei post). Conta solo mentre la zona si vede. **Da provare su un player vero** (giri con i widget di XLR).

## Permessi, navigazione e download della finestra del player (dalla 4.0.13-onda.35)

Oltre a quanto fatto nella onda.32 (sotto), `onda/webguard.ts` → `installFrameGuards` sulla finestra del player:

- **permessi**: la posizione solo alle pagine del player (renderer `file://`, widget dal server interno), come prima;
  a una pagina esterna nessun permesso, e anche `navigator.permissions` risponde `denied` (prima la posizione la
  riceveva qualsiasi frame, comprese le pagine dei siti mostrate nei widget);
- **la finestra resta sul player**: `will-navigate` verso un indirizzo che non è la pagina del player si annulla. Senza,
  su uno schermo touch un tocco vale come gesto dell'utente e una pagina esterna può fare `top.location = …`
  (Chromium lo blocca solo senza gesto) e sostituire il player;
- **niente download** dalla finestra del player (un chiosco non ha dove salvarli: prima finivano nella cartella
  Download dell'utente) e niente `<webview>`.

- **frame senza indirizzo proprio** (revisione del 25/12/2026): un frame `about:srcdoc`, `about:blank`, `data:` o
  `blob:` creato da una pagina esterna conta come quella pagina (`frameAddress`: origine del frame, o del primo frame
  sopra con un'origine vera), non più come pagina del player; le richieste senza frame (worker) decide il `referrer`;
  il controllo dei permessi con origine vuota risponde no.

Registro: righe `[ONDA] Pagina esterna: permesso negato …`, `… tentativo di portare via la finestra …`,
`[ONDA] Download dalla finestra del player bloccato …` (una per sito).

**Viste separate per le pagine esterne: non servono.** Le pagine dei siti nei widget sono iframe di un'altra origine
e Chromium le fa girare in un processo a parte (isolamento dei siti): una pagina bloccata in un ciclo infinito non
ferma il player. Provato in Electron vero con un sito ostile (`scripts/test-webguard.sh`, in CI con xvfb): server
interno irraggiungibile, posizione negata, finestra non portata via neanche con un gesto, download annullato,
contatore del player che continua mentre la pagina esterna è bloccata per 3 secondi.

**Sandbox della finestra principale: resta spenta.** Il preload (codice di Xibo, `src/shared`) usa `child_process`,
`crypto` e `util`, che un preload con la sandbox non può caricare: accenderla fermerebbe il player. Le pagine
esterne non arrivano comunque al preload (`contextIsolation`, origine diversa). Tolto il file rimasto
`src/preload/index copy.ts`.

## Marchio del partner (dalla 4.0.13-onda.34, con Onda 0.127.0)

L'hello di Onda risponde con `brand: {name, console}`: il nome del Partner con marchio proprio o del cliente
white-label (prima dell'abbinamento dal dominio con cui il player raggiunge Onda, dopo dal cliente dello schermo),
altrimenti «Onda». Il player lo conserva in `onda.json` (`onda/brand.ts` lo pulisce: testo breve, niente caratteri di
controllo) e lo usa nella schermata di abbinamento (nome al posto del logo di Onda, «Inserisci questo codice in
<console>»), nella barra in alto e nel titolo della finestra («<nome> Player»). Il nome del programma installato, del
servizio e delle cartelle resta «Onda Player» (aggiornamenti e installazioni esistenti dipendono da quei nomi).

## Pagine web esterne isolate (dalla 4.0.13-onda.32)

Fino alla onda.31 la finestra del player aveva `webSecurity: false` (come nel player di Xibo) e il server interno
(porta 9696) rispondeva con `Access-Control-Allow-Origin: *`. Una pagina di un sito esterno mostrata in un widget
poteva quindi leggere `http://localhost:9696/info` (chiave hardware, posizione), chiamare `/trigger` e
`/duration/*` (cambiare quello che va in onda) e leggere i servizi http della rete della sede (router, stampanti).
Provato il 20 dicembre 2026 in Electron 43 con una pagina ostile in un iframe: prima leggeva `/info` e mandava il
trigger, adesso no. Dalla onda.32:

1. `webSecurity: true` nella finestra del player;
2. CORS del server interno solo per le pagine del player (`file://`, che si presenta come `null`, e
   `http://localhost:9696`, `127.0.0.1`, `[::1]`);
3. `onda/webguard.ts` (`webRequest.onBeforeRequest`): una richiesta che parte da un frame di un sito esterno verso
   localhost / 127.x / ::1 (qualsiasi porta) si blocca; da un sito pubblico verso un indirizzo della rete della sede
   (10.x, 172.16-31.x, 192.168.x, 169.254.x, 100.64/10, fc00::/7, fe80::/10, nomi senza dominio o .local/.lan) pure.
   Una pagina della rete della sede (es. il monitor della coda `http://192.168.1.20:9710/sala`) chiama la rete
   della sede senza problemi. Registro: `[ONDA] Pagina esterna: richiesta bloccata (…): sito → destinazione`.

Provato con il loop della demo (app di Onda: QR, orari, meteo con i dati del giorno, testi; immagini e promo
verticale): tutto si vede, nessun errore. Limiti noti: i data connector di Xibo che chiamano API esterne senza CORS
non funzionano più (Onda non li usa); i widget «Embedded» con i display tags non ricevono `xiboIC.set` dalla pagina
del player (stessa ragione, Onda non li usa).

**Fuse di Electron** (stessa versione, `forge.config.cjs`, `@electron-forge/plugin-fuses`): `RunAsNode`,
`EnableNodeOptionsEnvironmentVariable` ed `EnableNodeCliInspectArguments` spente. L'eseguibile del player non esegue
codice Node per altri (`ELECTRON_RUN_AS_NODE=1 onda-player -e …` non fa niente), non legge `NODE_OPTIONS` e non
accetta `--inspect`. Verificato sul .deb (`npx @electron/fuses read --app …`); il server della coda
(`utilityProcess`) parte lo stesso. Integrità dell'ASAR non attiva: l'app non è impacchettata in ASAR (cambio da
provare su Windows) e su Linux Electron non la controlla.

**App in ASAR con controllo d'integrità** (stessa versione): `asar: true` (moduli nativi fuori, in
`app.asar.unpacked`, con `@electron-forge/plugin-auto-unpack-natives`), fuse `OnlyLoadAppFromAsar` ed
`EnableEmbeddedAsarIntegrityValidation`. Su Windows il player controlla l'archivio: la build su GitHub installa il .msi,
avvia il player contro un finto Onda (si presenta), poi cambia una lettera nell'indice dell'archivio e verifica che il
player non parta più (provato il 20 dicembre 2026). Su Linux Electron non fa il controllo, ma il .deb con l'archivio
funziona (database, server dei contenuti, server della coda).

## Server della coda della sede (dalla 4.0.13-onda.31)

In Onda (dalla 0.92.0), Gestione code › sede › Server › «Dentro Onda Player», si sceglie lo schermo il cui player fa
da server della coda (di solito il mini PC del monitor di sala). L'hello porta allora `config.queue_server`:
versione, dimensione e SHA-256 del pacchetto, chiave e segreto del server (già abbinato alla sede, niente codice) e
porta (9710). Il player (`src/main/onda/queue.ts`):

1. scarica il pacchetto da `GET <onda>/api/player/queue/file` con la sua chiave hardware e il suo segreto, controlla
   dimensione e impronta, lo estrae (fflate, niente percorsi fuori dalla cartella) in `<dati>/onda/coda/app/<versione>/`;
2. scrive l'identità in `<dati>/onda/coda/data/identity.json` (lì anche il database della coda, `coda.db`);
3. avvia `dist/src/main.js` con `utilityProcess.fork` (il Node di Electron 43, 24.x, ha `node:sqlite`), lo riavvia
   se si ferma (5 s, poi attese crescenti fino a 5 minuti) e riferisce lo stato nell'hello (`queue_server`:
   downloading, starting, running, failed con il motivo, per esempio porta occupata);
4. tiene l'ultima proposta in `<dati>/onda/coda/offer.json` e all'avvio riparte da lì **senza aspettare Onda**: la
   coda della sede funziona anche senza Internet;
5. se Onda non manda più la proposta (schermo cambiato, server ritirato, licenza senza gestione code) lo ferma.

Il programma del server della coda (repository privato `onda-coda`) **non fa parte di Onda Player**: lo manda Onda
solo al player scelto. Firewall: regola «Onda Player - server della coda» (porta 9710, solo rete locale, solo il
programma del player) creata dall'aggiornatore di Windows e da `onda-kiosk.ps1`; nell'immagine dei mini PC Linux la
porta è aperta in `nftables.conf` (i mini PC installati prima vanno aggiornati a mano: `tcp dport { 9697, 9710 }`).

## «Riavvia» da Onda (dalla 4.0.13-onda.30)

«Riavvia» di Onda Console arriva al player come comando del motore con codice `reboot` (Onda lo crea nel motore dalla
0.81.1, con la stringa `refresh`). Fino alla onda.29 il player eseguiva la stringa e si limitava a ricaricare la
finestra; dalla onda.30 riconosce il codice e **riavvia l'applicazione** (`relaunchPlayer`, lo stesso del watchdog).
I riavvii contano insieme a quelli per i blocchi: dopo 5 in 10 minuti, con l'impostazione «riavvia il PC» accesa, si
riavvia il computer (al massimo una volta all'ora). Il player dichiara la capacità `reboot` nell'hello, così Onda dice
quale dei due succede.

## Cambio di motore quando il cliente cambia istanza (dalla 4.0.13-onda.29)

Quando un cliente passa da un'istanza condivisa a una dedicata (Onda 0.74.0, `cliente-esporta`/`cliente-importa`),
l'istanza nuova ha un motore suo. Nell'hello Onda manda allora `cms_move: true` con indirizzo e chiave del motore nuovo:
se sono diversi da quelli in uso, il player usa il trasferimento di Xibo (`src/main/cms/transferCms.ts`, lo stesso del
comando «cambia CMS»): manda gli ultimi registri e riproduzioni al motore vecchio, svuota la libreria, si registra nel
motore nuovo e riprende anche dopo un riavvio. Onda ricollega il display allo stesso schermo (come «Sostituisci il
dispositivo»), senza codici da scrivere. Senza `cms_move` un indirizzo del motore diverso non sposta mai il player.
Da provare con un player vero.

## Server locale (porta 9696)

Il player serve layout, contenuti e pacchetti HTML al proprio renderer su `http://localhost:9696`. Nel player Xibo
originale il server ascolta su tutte le interfacce: chiunque nella rete della sede poteva chiamare `POST /trigger` e
far partire le azioni interattive, senza credenziali. Onda Player ascolta solo su `127.0.0.1` e, se il sistema ha
IPv6, su `::1`: dalla LAN la porta risulta chiusa.

Conseguenza: il "webhook del player" di Xibo non si può chiamare da un altro dispositivo. Gli eventi dalla rete della
sede arriveranno con la funzione Eventi e reazioni di Onda, su un endpoint separato con token e indirizzi ammessi.

## Scelta del monitor

In ordine di priorità:

0. da Onda Console (pagina dello schermo › Onda Player › Monitor): è il modo normale, il player lo riceve da solo;
1. opzione `--display=2` (numero da 1, da sinistra a destra) oppure `--display=HDMI` (parte dell'etichetta);
2. variabile d'ambiente `ONDA_DISPLAY`;
3. file `onda.json` nella cartella dati del player: `{"display": 2}`.

Cartella dati: Windows `%APPDATA%\onda-player\`, Linux `~/.config/onda-player/` (snap: `~/snap/onda-player/current/.config/onda-player/`).
All'avvio il registro del player elenca i monitor trovati (`[ONDA] Monitor disponibili: 1: … | 2: …`).
Se il monitor viene staccato e ricollegato, il player torna su quello scelto. Dimensione e posizione del profilo del display
(sizeX, offsetX, …) restano valide e sono relative al monitor scelto.

## Aggiornare dall'originale

```bash
git remote add upstream https://github.com/xibosignage/electron-player.git   # una volta
git fetch upstream --tags
git merge v4.0.14            # il tag del nuovo rilascio di Xibo
# conflitti attesi solo nei file della tabella sopra
git tag v4.0.14-onda.1 && git push && git push --tags   # parte la build
```

## Compilare

Come l'originale (`npm ci`, `npm run make`). Su GitHub: tag `v*` oppure Actions › "Onda Player - build" › Run workflow.
Gli installer non sono firmati: Windows SmartScreen chiede conferma al primo avvio. Per toglierlo serve un certificato
di firma del codice (Azure Trusted Signing o un certificato EV).

## Porta dei contenuti occupata

Il player passa layout, video e pagine alla sua finestra con un piccolo server su `localhost:9696` (`src/main/express.ts`,
solo `127.0.0.1` e `::1`). Se un altro programma tiene occupata quella porta, il player riprova ogni 10 secondi, ma
intanto la finestra chiede i file all'altro programma e lo schermo resta grigio. Su Windows capita per esempio con
WSL: `wslrelay.exe` inoltra a Windows le porte aperte dentro Linux (rimedio: `localhostForwarding=false` sotto
`[wsl2]` in `%UserProfile%\.wslconfig`, poi `wsl --shutdown`).

Dalla versione 4.0.13-onda.16 il player lo dice a Onda (`hello` › `file_server`: `ok`, `port`, `error`, `owner`,
`since`). Il nome del programma lo cerca con `netstat -ano` e `tasklist` su Windows, e con `ss -ltnp` su Linux
(`src/main/onda/fileserver.ts`). Quando la porta si occupa o si libera, il player manda subito un `hello`. Onda mostra
l'avviso nella scheda dello schermo e in Onda Admin › Onda Player.

## Riproduzione per il monitoraggio

Dalla versione 4.0.13-onda.19 il player tiene l'ora dell'ultimo contenuto partito (`widgetStart` dal renderer e
`layoutStart`) e la manda a Onda nell'`hello` (`playback`: `started_at`, `last_play_at`, `layout`;
`src/main/onda/playback.ts`). Se lo schermo è collegato e in orario ma da N minuti non parte nessun contenuto, per
esempio uno schermo grigio, il monitoraggio di Onda apre il problema "Nessuna riproduzione".

## Controllo remoto (dalla 4.0.13-onda.22)

Dalla scheda dello schermo in Onda (0.36.0 o successiva), chi ha il permesso "Controllo remoto VNC" (ruolo Tecnico,
funzione della licenza) apre lo schermo del player nel browser, con mouse e tastiera o in sola visione.

- **Richiesta:** arriva sul collegamento degli eventi (`{"type": "remote", "action": "start"}`) o, se il player non è
  collegato, nella risposta al prossimo hello (campo `remote`): al massimo un minuto.
- **Server VNC:** parte solo durante la sessione, su una porta libera di **127.0.0.1** (mai raggiungibile dalla rete
  della sede), con una password nuova a ogni sessione.
  - Windows: TightVNC 2.8.85 (GPLv2) in modalità applicazione (`resources/vnc/tvnserver.exe -run`, niente servizio né
    amministratore), impostazioni in `HKCU\Software\TightVNC\Server` (`LoopbackOnly`, `RfbPort`, `Password`...). La
    password viene tolta dal registro a fine sessione. Il workflow di build scarica il pacchetto ufficiale e ne
    controlla l'impronta SHA-256.
  - Linux (sessione X11): `x11vnc -localhost -once`, password in un file che x11vnc cancella appena letto. È una
    dipendenza del .deb (e nello snap). Con Wayland vede solo le finestre X11.
  - Il player dice a Onda se può farlo (capacità `remote` nell'hello).
- **Collegamento:** il player apre lui una WebSocket verso Onda (`<onda>/api/player/remote/<sessione>`) con chiave
  hardware, segreto e gettone della sessione; quando Onda Admin arriva riceve `{"type": "open"}`, si collega al server
  VNC locale e porta i byte nei due sensi. Nessuna porta aperta nella sede.
- **Fine:** Onda Admin chiude, Onda manda `stop`, durata massima (60 minuti) o chiusura del player: il server VNC si
  ferma. Registro: righe `[ONDA] Controllo remoto: …`.
- **Prova automatica (Linux):** nel repository di Onda, `sh tests/e2e/run.sh remote-player` compila questo modulo e lo
  prova con x11vnc su uno schermo virtuale e la pagina di Onda Admin (noVNC) in Chromium.

## Scanner e scheda prodotto (dalla 4.0.13-onda.23)

Con il catalogo prodotti e gli eventi attivi per il cliente (Onda 0.37.0 o successiva), uno **scanner USB in modalità
tastiera** collegato al PC del player apre la scheda dell'articolo letto.

- **Riconoscimento:** il player guarda i tasti che arrivano alla sua finestra (`before-input-event`) e riconosce la
  raffica dello scanner con `onda-scanner.js`, **copia identica** di `backend/app/static/js/onda-scanner.js` di Onda
  (quando cambia là va ricopiato qui; la prova `tests/e2e/run.sh product-player` di Onda controlla che siano uguali).
  Lo scanner scrive molto più veloce di una persona e chiude con Invio: dal secondo tasto veloce in poi i tasti non
  arrivano allo schermo. Codici normalizzati come in Onda (UPC-A ed EAN-13 senza zeri iniziali → EAN-13).
- **Catalogo in cache:** il pacchetto regole porta `catalog.version`; quando cambia il player scarica
  `/api/player/catalog` (articoli della sua sede con il prezzo della sede, schede, tema), le foto e `product-card.js`
  / `.css` di Onda in `<dati>/onda/catalog`. Funziona anche senza rete.
- **Scheda:** pagina del server interno `http://127.0.0.1:9696/onda/product?app=<id>`, che Onda mette nel layout di
  reazione (interruzione o zona del cambio template). Legge l'ultimo codice (`/onda/product.json`) e si aggiorna da sola
  a ogni lettura, senza tornare al loop. Codice non trovato: il testo scelto nell'app ("Articolo non disponibile").
- **Evento:** ogni lettura è un evento `barcode.scanned` della fonte con quel tipo (Onda › Eventi › Fonti › Scanner),
  eseguito subito con le regole in memoria e riferito a Onda: `{code, product, name, found: "sì"}`; un codice non
  trovato va **solo come impronta** (`code_hash`, SHA-256 troncato), mai in chiaro (privacy: tessere, documenti).
- Registro: righe `[ONDA] Scanner: …` e `[ONDA] Catalogo …`.

Dalla **4.0.13-onda.24** (con Onda 0.50.0):
- **Impostazioni dello scanner** da Onda › Catalogo › Scanner, nel pacchetto del catalogo (`scanner`): prefisso e
  suffisso aggiunti dallo scanner (tolti prima della ricerca) e **"Tutti i tasti allo scanner"** (di serie sì): lo
  schermo non riceve lettere, numeri e Invio, nemmeno il primo carattere della raffica, che prima arrivava alla pagina.
- **Catalogo incrementale:** con un catalogo di Onda 0.50 in cache il player chiede `/api/player/catalog?since=<sua
  versione>` e riceve solo gli articoli cambiati (`delta`, `removed` con gli id), che unisce a quelli che ha. Se Onda
  non ricorda più quella versione manda tutto.
- **Foto ridotte:** Onda manda le foto degli articoli già ridotte per lo schermo (lato lungo 1280 px, WebP).
- **Avviso sui prezzi:** se il player resta senza messaggi da Onda più delle ore impostate (di serie 24), la scheda
  scrive "Prezzi aggiornati al … : potrebbero essere cambiati".


## Schermo touch (dalla 4.0.13-onda.25)

Si attiva in Onda › Schermi › scheda dello schermo › **Schermo touch** (pagine, domini ammessi, secondi senza
tocchi, conto alla rovescia, invito); il player la riceve con il contatto periodico (`touch` in `onda.json`).

- **In attesa:** una vista trasparente sopra il player mostra l'invito e prende il primo tocco (anche sopra i widget
  del motore, che altrimenti se lo terrebbero).
- **Navigazione:** la prima pagina si apre in una vista a parte con la barra in basso (pagine, Indietro, Torna ai
  contenuti). Sessione separata solo in memoria (`onda-touch`): cookie, cache e dati si cancellano a ogni fine.
  Niente finestre nuove (un link "nuova finestra" ammesso si apre nella stessa vista), download, permessi
  (fotocamera, posizione, notifiche) né pagine fuori dai domini ammessi (`will-navigate`, `will-redirect`).
  Il loop del motore continua sotto, senza audio. Lo scanner funziona anche mentre si naviga.
- **Inattività:** dopo i secondi impostati compare il conto alla rovescia sopra la pagina; un tocco lo annulla,
  altrimenti la pagina si chiude e tornano contenuti, audio e invito. Una reazione a un evento (scanner, webhook)
  chiude subito la navigazione; fuori orario non si apre.
- **Uso:** quante navigazioni e quanto sono durate vanno a Onda nel contatto successivo (scheda dello schermo).
- **Decisioni** in `onda-touch.js`, copia **identica** di `backend/app/static/js/onda-touch.js` di Onda (lo stesso
  codice di Onda Player Web): quando cambia in Onda va ricopiato qui.
- **Prova:** `sh scripts/test-touch.sh` (Electron vero, siti https finti); in CI `.github/workflows/onda-test.yml`.
  (La nota del 9 dicembre "Electron 43 vuole AVX" era sbagliata: vedi l'immagine per i mini PC.)
- **Zone tocco (dalla 4.0.13-onda.26, con Onda 0.53.0):** fino a 6 rettangoli dello schermo con un nome (scheda
  dello schermo › Schermo touch › Zone tocco). In attesa, un tocco in una zona non apre la navigazione: diventa
  l'evento `touch.zone` (`data.zone` = nome) della fonte di Onda che accetta quel tipo (Eventi › Fonti › Schermo
  touch), eseguito qui come quelli dello scanner e riferito a Onda (`local_event`, `ip` = `touch`). Un doppio tocco
  sulla stessa zona entro 0,8 secondi vale uno. Con le sole zone (nessuna pagina) la vista trasparente prende i
  tocchi ma fuori dalle zone non succede niente. "Mostra i bordi delle zone" li disegna per le prove.
