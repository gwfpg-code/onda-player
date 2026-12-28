/*
 * Onda Player - provisioning e sincronizzazione con Onda (AGPLv3, come il progetto originale).
 *
 * Il player non configurato si presenta a Onda (POST <onda>/api/player/hello) con la sua chiave
 * hardware e un segreto generato al primo avvio, e mostra il codice di 6 caratteri ricevuto.
 * Quando in Onda qualcuno inserisce il codice, la risposta contiene indirizzo e chiave del motore,
 * nome, monitor, schermata di attesa e hash del PIN. Poi il player continua a presentarsi ogni
 * pochi minuti e applica le modifiche fatte da Onda Console.
 *
 * Orari di accensione: arrivano con la configurazione e restano in onda.json, quindi valgono anche
 * senza rete. Ogni 30 secondi il player controlla l'orario: fuori orario spegne il monitor (power.ts),
 * alla riaccensione lo riaccende. Il nero pubblicato da Onda fuori orario resta come rete di sicurezza.
 *
 * File nella cartella dati del player:
 *   onda.json            impostazioni (onda_url, display, splash, pin_hash, hours): le scrive anche l'installer
 *   onda/identity.json   segreto del dispositivo (non si copia su altri dispositivi)
 *   onda/splash.<ext>    logo del cliente per la schermata di attesa
 */
import { handleRemote, remoteAvailable } from './remote';
import { captureReport } from './capture';
import { app, BrowserWindow, ipcMain, powerMonitor, safeStorage, screen } from 'electron';
import { execFileSync } from 'child_process';
import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'fs';
import { hostname } from 'os';
import { join } from 'path';
import { cleanBrand } from './brand';
import { dataDir, orderedDisplays } from './onda';
import { forcedOff, isOn, normalize } from './hours';
import { identifyHtml, identifySeconds } from './identify';
import { applyTouchConfig, buttonEvent, touchReport, touchSent } from './touch';
import { addCoverSpan, addTimedPlay, coverReport, coverSent, timedReport, timedSent } from './timedplays';
import { handleOffer, hasUpdater, securityReport, updateReport } from './updater';
import { fileServerStatus, onFileServerChange } from './fileserver';
import { playbackReport } from './playback';
import { handleQueueServer, queueReport, startSavedQueueServer } from './queue';
import { keepDisplayAwake, monitorOff, monitorOn, supported, PowerResult } from './power';
import { deviceKeyArg, outputNumber } from './output';
import { syncOutputs } from './outputs';

export type PlayerOpts = { autostart: boolean; window: 'fullscreen' | 'window'; on_top: boolean; reboot_pc: boolean;
  updated_at?: string };
const OPTS_DEFAULT: PlayerOpts = { autostart: true, window: 'fullscreen', on_top: true, reboot_pc: true };

type OndaSettings = {
  onda_url?: string; display?: string | number; splash?: 'onda' | 'client' | 'black'; pin_hash?: string;
  tenant?: string; hours?: any; player_opts?: PlayerOpts; touch?: any; composition?: any;
  brand?: { name: string; console: string };      // nome del partner (Onda 0.127.0): schermata di abbinamento, barra
  forced_off?: { until: string | null } | null;   // spento a mano da Onda Console (comando «Spegni»)
};

let hardwareKey = '';
let lastStatus: any = { status: 'unknown' };
let syncTimer: NodeJS.Timeout | null = null;
let allowQuit = false;
let onDisplayChange: (() => void) | null = null;
let onOptsChange: ((o: PlayerOpts) => void) | null = null;
let startupInfo: () => any = () => ({});
// cliente spostato su un'altra istanza di Onda (cms_move): indirizzo e chiave del motore attuali e trasferimento
let currentCms: () => { url: string; key: string } = () => ({ url: '', key: '' });
let moveCms: ((url: string, key: string) => Promise<void>) | null = null;
let cmsMoving = false;
const sameUrl = (a: string, b: string) => a.trim().replace(/\/+$/, '').toLowerCase() === b.trim().replace(/\/+$/, '').toLowerCase();

const settingsFile = () => join(dataDir(), 'onda.json');
const identityFile = () => join(dataDir(), 'onda', 'identity.json');

/** Nome con cui si presenta il player e nome di Onda Console, dal marchio del partner (Onda 0.127.0). */
export function brand(): { name: string; console: string } {
  const b = readSettings().brand;
  return { name: b?.name || 'Onda', console: b?.console || 'Onda Console' };
}

export function readSettings(): OndaSettings {
  try {
    return existsSync(settingsFile()) ? JSON.parse(readFileSync(settingsFile(), 'utf-8')) : {};
  } catch {
    return {};
  }
}

function writeSettings(patch: OndaSettings) {
  const merged = { ...readSettings(), ...patch };
  mkdirSync(dataDir(), { recursive: true });
  writeFileSync(settingsFile(), JSON.stringify(merged, null, 2));
}

let secretCache = '';

export function gateToken(s: string): string {
  const h = createHash('sha256').update(s).digest('hex');
  return createHash('sha256').update(`onda-engine-gate:${h}`).digest('hex');
}

/** Motore, livello 2 (Onda 0.131.0): identità del player sulle richieste al motore (XMDS e file), che l'edge fa
 *  controllare a Onda prima di passarle a Xibo. Vuote finché il player non è collegato a Onda. */
export function engineHeaders(): Record<string, string> {
  if (!hardwareKey || !ondaUrl()) {
    return {};
  }
  // settima revisione: al motore non va il segreto del dispositivo (chi gestisce o registra il motore potrebbe
  // presentarsi a Onda al posto dello schermo) ma un valore derivato, che Onda sa ricalcolare e che apre solo il
  // portinaio del motore: sha256("onda-engine-gate:" + sha256(segreto)), come app/engine_gate.py gate_token
  secretCache = secretCache || gateToken(secret());
  return { 'X-Onda-Hardware-Key': hardwareKey, 'X-Onda-Secret': secretCache };
}

/** Protezione del sistema per il segreto (Sicurezza, punto 5; secondo giro del 26 dicembre 2026): solo su Windows,
 *  con DPAPI legata all'utente di Windows (chi avvia il PC da una chiavetta non la legge). Su Linux no: nei chioschi
 *  con accesso automatico il portachiavi è chiuso (Electron chiederebbe una password sullo schermo o non decifrerebbe)
 *  e senza portachiavi cifrerebbe con una chiave fissa; lì il file resta in chiaro (0600) come prima. */
function osProtection(): boolean {
  try {
    return process.platform === 'win32' && safeStorage.isEncryptionAvailable();
  } catch {
    return false;
  }
}

let secretMem = '';

function writeSecret(s: string) {
  mkdirSync(join(dataDir(), 'onda'), { recursive: true });
  const body = osProtection()
    ? { secret_enc: safeStorage.encryptString(s).toString('base64') }
    : { secret: s };
  writeFileSync(identityFile(), JSON.stringify(body), { mode: 0o600 });
}

function secret(): string {
  if (secretMem) {
    return secretMem;
  }
  secretMem = readOrCreateSecret();
  return secretMem;
}

const failFile = () => `${identityFile()}.errori`;

function readOrCreateSecret(): string {
  try {
    if (existsSync(identityFile())) {
      const data = JSON.parse(readFileSync(identityFile(), 'utf-8'));
      if (typeof data.secret_enc === 'string' && data.secret_enc) {
        const s = safeStorage.decryptString(Buffer.from(data.secret_enc, 'base64'));
        if (s.length < 32) {
          throw new Error('segreto decifrato non valido');
        }
        rmSync(failFile(), { force: true });
        return s;
      } else if (typeof data.secret === 'string' && data.secret.length >= 32) {
        if (osProtection()) {
          writeSecret(data.secret);          // segreto di prima, in chiaro: da ora cifrato
        }
        return data.secret;
      }
    }
  } catch (e) {
    // segreto cifrato che non si legge. Può essere definitivo (disco copiato su un altro PC, altro utente di Windows)
    // o passeggero (chiave di Chromium in «Local State» non ancora leggibile dopo uno spegnimento brusco). Settima
    // revisione: il file NON si sovrascrive subito. Per questo avvio si usa un segreto provvisorio (Onda lo rifiuta
    // senza cambiare niente) e solo dopo 3 avvii falliti di fila se ne crea uno nuovo, tenendo una copia del vecchio:
    // da lì serve rilasciare il dispositivo da Onda Admin, come per un player reinstallato.
    let fails = 1;
    try {
      fails = (parseInt(readFileSync(failFile(), 'utf-8'), 10) || 0) + 1;
    } catch { /* primo errore */ }
    console.error(`[ONDA] Identità del player non leggibile (avvio ${fails} di 3 prima di crearne una nuova)`,
      e instanceof Error ? e.message : e);
    if (fails < 3) {
      try {
        writeFileSync(failFile(), `${fails}`);
      } catch { /* si riprova al prossimo avvio */ }
      return randomBytes(32).toString('hex');
    }
    try {
      copyFileSync(identityFile(), `${identityFile()}.illeggibile`);     // per l'assistenza: non si perde
      rmSync(failFile(), { force: true });
    } catch { /* niente da salvare */ }
  }
  const s = randomBytes(32).toString('hex');
  writeSecret(s);
  return s;
}

/** Identità del dispositivo verso Onda (chiave hardware + segreto), usata anche dal collegamento eventi. */
export function deviceIdentity(): { hardwareKey: string; secret: string } {
  return { hardwareKey, secret: secret() };
}

/** Avvio automatico, finestra, primo piano, riavvio del computer: dal player o da Onda, vince la più recente. */
export function playerOpts(): PlayerOpts {
  const o: any = readSettings().player_opts || {};
  return {
    autostart: o.autostart !== false, window: o.window === 'window' ? 'window' : 'fullscreen', on_top: o.on_top !== false,
    reboot_pc: o.reboot_pc !== false, updated_at: o.updated_at || '',
  };
}

function storeOpts(o: PlayerOpts) {
  const before = playerOpts();
  writeSettings({ player_opts: o });
  const after = playerOpts();
  if (JSON.stringify({ ...before, updated_at: '' }) !== JSON.stringify({ ...after, updated_at: '' }) && onOptsChange) {
    onOptsChange(after);
  }
}

/** Cambiate sul player (finestra Impostazioni): valgono subito e vanno a Onda al prossimo contatto. */
export function setPlayerOpts(o: Partial<PlayerOpts>) {
  storeOpts({ ...playerOpts(), ...o, updated_at: new Date().toISOString() });
  void hello();
}

export function ondaUrl(): string {
  const saved = process.env.ONDA_URL || readSettings().onda_url;
  if (saved) {
    return saved.replace(/\/+$/, '');
  }
  // Installer scaricato da Onda Console: l'indirizzo è nel registro (Windows) o in /etc/onda-player (Linux).
  // Lo copio in onda.json, così resta anche dopo un aggiornamento con un installer senza indirizzo.
  const fromInstaller = installerUrl();
  if (fromInstaller) {
    writeSettings({ onda_url: fromInstaller });
    console.log(`[ONDA] Indirizzo di Onda dall'installer: ${fromInstaller}`);
  }
  return fromInstaller;
}

let installerChecked = false;

/** Indirizzo di Onda lasciato dall'installer, se valido; letto una volta sola. */
export function installerUrl(): string {
  if (installerChecked) {
    return '';
  }
  installerChecked = true;
  let url = '';
  try {
    if (process.platform === 'win32') {
      const out = execFileSync('reg', ['query', 'HKLM\\SOFTWARE\\Onda\\Onda Player', '/v', 'OndaUrl'],
        { encoding: 'utf-8', windowsHide: true, timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] });
      url = (/OndaUrl\s+REG_SZ\s+(\S+)/.exec(out) || [])[1] || '';
    } else if (process.platform === 'linux' && existsSync('/etc/onda-player/onda.json')) {
      url = JSON.parse(readFileSync('/etc/onda-player/onda.json', 'utf-8')).onda_url || '';
    }
  } catch {
    return '';                                  // nessun indirizzo dall'installer
  }
  url = `${url}`.trim().replace(/\/+$/, '');
  return /^https?:\/\/[A-Za-z0-9.-]+(:[0-9]{1,5})?(\/[A-Za-z0-9._~/-]*)?$/.test(url) ? url : '';
}

export function splashMode(): string {
  return readSettings().splash || 'onda';
}

/** Con il player configurato da Onda il layout predefinito del motore (logo Xibo) non va mai in onda. */
export function managedByOnda(): boolean {
  return !!ondaUrl();
}

export function pinRequired(): boolean {
  return !!readSettings().pin_hash;
}

export function checkPin(pin: string): boolean {
  const stored = readSettings().pin_hash || '';
  const [algo, salt, hex] = stored.split('$');
  if (algo !== 'sha256' || !salt || !hex) {
    return true;            // nessun PIN impostato
  }
  const got = createHash('sha256').update(salt + `${pin}`).digest();
  const want = Buffer.from(hex, 'hex');
  return got.length === want.length && timingSafeEqual(got, want);
}

async function downloadSplash(base: string) {
  const target = join(dataDir(), 'onda', 'splash.png');
  try {
    // identità negli header, non nell'indirizzo: così il segreto non finisce nei log di accesso
    const res = await fetch(`${base}/api/player/splash`, {
      headers: { 'X-Onda-Hardware-Key': hardwareKey, 'X-Onda-Secret': secret() },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      if (res.status === 404 && existsSync(target)) {
        unlinkSync(target);
      }
      return;
    }
    mkdirSync(join(dataDir(), 'onda'), { recursive: true });
    writeFileSync(target, Buffer.from(await res.arrayBuffer()));
  } catch (e) {
    console.warn('[ONDA] Logo del cliente non scaricato', e);
  }
}

/** Un contatto con Onda. Ritorna lo stato per la schermata del player. */
export async function hello(): Promise<any> {
  const base = ondaUrl();
  if (!base) {
    lastStatus = { status: 'no-url' };
    return lastStatus;
  }
  const displays = orderedDisplays().map((d, i) => ({
    index: i + 1, label: `${(d as any).label || d.id}`, width: d.size.width, height: d.size.height,
  }));
  const sentTouch = touchReport();             // navigazioni dello schermo touch dall'ultimo contatto riuscito
  const sentTimed = timedReport();             // comparse dei contenuti a tempo (Onda 0.127.0)
  const sentCover = coverReport();             // zone interattive sopra la principale (Onda 0.131.0)
  try {
    const res = await fetch(`${base}/api/player/hello`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        hardware_key: hardwareKey, secret: secret(), platform: process.platform,
        version: app.getVersion().includes('onda') ? app.getVersion() : `${app.getVersion()}-onda`, hostname: hostname(), displays,
        capabilities: [...(supported() && outputNumber() === 1 ? ['monitor_power', 'power_override'] : []),
          ...(hasUpdater() ? ['auto_update'] : []), ...(remoteAvailable() ? ['remote'] : []), 'identify', 'reboot',
          'director', 'outputs'], monitor: lastPower,
        // Multi display (Onda 0.131.0): uscita N del PC, con la chiave dell'uscita 1
        device: { key: outputNumber() > 1 ? deviceKeyArg() : hardwareKey, output: outputNumber(),
          ...(outputNumber() > 1 ? { secret: process.env.ONDA_DEVICE_SECRET || '' } : {}) },
        update: updateReport(), file_server: fileServerStatus(), playback: playbackReport(),
        player_opts: readSettings().player_opts?.updated_at ? playerOpts() : undefined, startup: startupInfo(),
        touch: sentTouch, security: securityReport(), queue_server: queueReport(),
        timed_plays: sentTimed.length ? sentTimed : undefined,
        covered: sentCover.length ? sentCover : undefined,
        capture: captureReport(),              // sorgente locale: schede video viste e stato (Onda 0.133.0)
      }),
      signal: AbortSignal.timeout(15000),
    });
    const body: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      lastStatus = { status: 'error', error: body.error || `Onda ha risposto ${res.status}`, url: base };
      return lastStatus;
    }
    lastStatus = { ...body, url: base };
    touchSent(sentTouch);
    timedSent(sentTimed);
    coverSent(sentCover);
    const b = cleanBrand(body.brand);
    if (b && (b.name !== readSettings().brand?.name || b.console !== readSettings().brand?.console)) {
      writeSettings({ brand: b });
    }
    if (body.remote) {
      handleRemote(body.remote);           // controllo remoto chiesto da Onda Admin (senza collegamento eventi)
    }
    if (Array.isArray(body.commands)) {
      body.commands.forEach((c: any) => handleCommand(c));   // comandi da Onda Console (senza collegamento eventi)
    }
    if (body.status === 'configured' && body.config) {
      const before = readSettings();
      const c = body.config;
      writeSettings({ display: c.display || '', splash: c.splash || 'onda', pin_hash: c.pin_hash || '', tenant: c.tenant || '',
        hours: normalize(c.hours), forced_off: c.hours?.forced_off ?? null, touch: c.touch ?? null,
        composition: c.composition ?? null });
      void applyHours();
      applyTouchConfig();
      const theirs = c.player_opts;
      if (theirs?.updated_at && (!playerOpts().updated_at || Date.parse(theirs.updated_at) > Date.parse(playerOpts().updated_at!))) {
        storeOpts({ ...OPTS_DEFAULT, ...theirs });
      }
      if (c.splash === 'client') {
        await downloadSplash(base);
      }
      if (`${before.display || ''}` !== `${c.display || ''}` && onDisplayChange) {
        onDisplayChange();
      }
      // il cliente è passato a un'altra istanza di Onda (app/tenant_move.py): il motore cambia. Solo con il segnale
      // esplicito cms_move, mai per un indirizzo del motore diverso da solo (una configurazione sbagliata non deve
      // spostare i player). Il trasferimento è quello di Xibo: svuota la libreria, si registra nel motore nuovo e
      // riprende anche dopo un riavvio; Onda ricollega il display allo stesso schermo.
      if (c.cms_move && c.cms_url && c.cms_key && moveCms && !cmsMoving) {
        const cur = currentCms();
        if (!sameUrl(cur.url, c.cms_url) || cur.key !== c.cms_key) {
          cmsMoving = true;
          console.log(`[ONDA] Cambio di motore chiesto da Onda: ${cur.url} → ${c.cms_url}`);
          void moveCms(c.cms_url, c.cms_key).catch((e) => console.error('[ONDA] Cambio di motore non riuscito', e))
            .finally(() => { cmsMoving = false; });
        }
      }
      // server della coda della sede su questo player (queue.ts): avvia, aggiorna o ferma
      syncOutputs(c.outputs, hardwareKey, base, secret());   // Multi display: copie per i monitor in più (solo l'uscita 1)
      void handleQueueServer(base, { 'X-Onda-Hardware-Key': hardwareKey, 'X-Onda-Secret': secret() }, c.queue_server)
        .catch((e) => console.error('[ONDA] Server della coda', e));
      if (c.update) {
        // in sottofondo: il download può durare minuti
        void handleOffer(base, { 'X-Onda-Hardware-Key': hardwareKey, 'X-Onda-Secret': secret() }, c.update);
      }
    }
    return lastStatus;
  } catch (e: any) {
    lastStatus = { status: 'error', error: `Onda non raggiungibile (${base}): ${e?.message || e}`, url: base };
    return lastStatus;
  }
}

/** Sincronizzazione periodica delle impostazioni dopo la configurazione. */
function scheduleSync(seconds: number) {
  if (syncTimer) {
    clearTimeout(syncTimer);
  }
  syncTimer = setTimeout(async () => {
    const r = await hello();
    scheduleSync(r?.poll_seconds || 300);
  }, Math.max(10, seconds) * 1000);
}

// --------------------------------------------------------------------------
// Orari di accensione: spegnimento e riaccensione del monitor
// --------------------------------------------------------------------------
const HOURS_CHECK_MS = 30 * 1000;
const REASSERT_OFF_MS = 10 * 60 * 1000;     // fuori orario: rispegne se qualcuno l'ha riacceso (mouse, tasto)
let powerState: 'on' | 'off' | null = null;
let lastOffAt = 0;
let powerBusy = false;
let lastPower: (PowerResult & { state: string; at: string }) | null = null;
let hoursTimer: NodeJS.Timeout | null = null;

async function applyHours() {
  if (powerBusy || !managedByOnda() || outputNumber() > 1) {
    return;                                    // Multi display: i monitor li accende e spegne solo l'uscita 1
  }
  const st = readSettings();
  const want = !forcedOff(st.forced_off) && isOn(normalize(st.hours)) ? 'on' : 'off';
  const now = Date.now();
  if (want === powerState && !(want === 'off' && now - lastOffAt > REASSERT_OFF_MS)) {
    return;
  }
  powerBusy = true;
  try {
    if (powerState === null && want === 'on') {
      keepDisplayAwake(true);                  // all'avvio, in orario: niente da riaccendere
      powerState = 'on';
      return;
    }
    if (want === 'off' && !supported()) {
      powerState = 'off';                      // nessun metodo: resta lo schermo nero pubblicato da Onda
      return;
    }
    const r = want === 'off' ? await monitorOff() : await monitorOn();
    if (want === 'off') {
      lastOffAt = now;
    }
    if (powerState !== want || !r.ok) {
      console.log(`[ONDA] Orario: monitor ${want === 'off' ? 'spento' : 'acceso'} (${r.method})` +
        (r.ok ? '' : ` - non riuscito: ${r.error}`));
    }
    powerState = want;
    lastPower = { ...r, state: want, at: new Date().toISOString() };
  } finally {
    powerBusy = false;
  }
}

function startHoursControl() {
  if (hoursTimer) {
    return;
  }
  hoursTimer = setInterval(() => { void applyHours(); }, HOURS_CHECK_MS);
  void applyHours();
}

let identifyWins: BrowserWindow[] = [];

/** «Identifica» da Onda Console: nome dello schermo e sede su ogni monitor, per riconoscerlo sul posto. */
function identifyScreen(msg: any) {
  identifyWins.forEach((w) => !w.isDestroyed() && w.close());
  const seconds = identifySeconds(msg);
  const many = orderedDisplays().length > 1;
  identifyWins = orderedDisplays().map((d, i) => {
    const w = new BrowserWindow({
      x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height, frame: false,
      transparent: true, alwaysOnTop: true, focusable: false, skipTaskbar: true,
      webPreferences: { sandbox: true },
    });
    w.setAlwaysOnTop(true, 'screen-saver');
    const html = identifyHtml(msg, i, many);
    w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
    setTimeout(() => !w.isDestroyed() && w.close(), seconds * 1000);
    return w;
  });
  console.log(`[ONDA] Identifica: nome dello schermo mostrato per ${seconds} secondi`);
}

/** Comandi da Onda Console: dal collegamento eventi o nella risposta all'hello. */
export function handleCommand(msg: any) {
  if (msg?.type === 'identify') {
    identifyScreen(msg);
  }
}

/** Numero grande su ogni monitor per riconoscerli. */
function identify() {
  orderedDisplays().forEach((d, i) => {
    const w = new BrowserWindow({
      x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height, frame: false,
      transparent: true, alwaysOnTop: true, focusable: false, skipTaskbar: true,
      webPreferences: { sandbox: true },
    });
    const html = `<html><body style="margin:0;display:grid;place-items:center;height:100vh;background:rgba(23,22,27,.75);
      font:700 30vmin system-ui;color:#C8A15A">${i + 1}</body></html>`;
    w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
    setTimeout(() => !w.isDestroyed() && w.close(), 5000);
  });
}

// la porta dei contenuti si è liberata o occupata: Onda lo sa subito, non al contatto successivo
let fsTimer: NodeJS.Timeout | null = null;
onFileServerChange(() => {
  if (fsTimer) {
    clearTimeout(fsTimer);
  }
  fsTimer = setTimeout(() => {
    fsTimer = null;
    if (hardwareKey && ondaUrl()) {
      void hello();
    }
  }, 3000);
});

export function initOnda(opts: { hardwareKey: string; configured: boolean; reapplyDisplay: () => void;
  applyOpts: (o: PlayerOpts) => void; startup: () => any; cms?: () => { url: string; key: string };
  moveCms?: (url: string, key: string) => Promise<void> }) {
  hardwareKey = opts.hardwareKey;
  if (opts.cms) currentCms = opts.cms;
  if (opts.moveCms) moveCms = opts.moveCms;
  onDisplayChange = opts.reapplyDisplay;
  onOptsChange = opts.applyOpts;
  startupInfo = opts.startup;
  ipcMain.handle('onda-opts-get', () => ({ ...playerOpts(), startup: startupInfo() }));
  ipcMain.handle('onda-opts-set', (_e, pin: string, o: Partial<PlayerOpts>) => {
    if (!checkPin(pin)) {
      return { ok: false, error: 'PIN errato' };
    }
    const clean: Partial<PlayerOpts> = {
      autostart: !!o.autostart, window: o.window === 'window' ? 'window' : 'fullscreen', on_top: !!o.on_top,
      reboot_pc: !!o.reboot_pc,
    };
    setPlayerOpts(clean);
    return { ok: true };
  });
  if (opts.configured && ondaUrl()) {
    startSavedQueueServer({ 'X-Onda-Hardware-Key': hardwareKey, 'X-Onda-Secret': secret() });   // anche senza rete
    scheduleSync(20);
  }
  startHoursControl();                         // fa qualcosa solo con il player gestito da Onda e orari ricevuti
  ipcMain.handle('onda-status', () => ({ ...lastStatus, url: ondaUrl(), pin: pinRequired(),
    displays: orderedDisplays().length, hardwareKey }));
  ipcMain.handle('onda-hello', async () => {
    const r = await hello();
    if (r.status === 'configured') {
      scheduleSync(r.poll_seconds || 300);
    }
    return r;
  });
  ipcMain.handle('onda-set-url', (_e, url: string) => {
    const clean = `${url || ''}`.trim().replace(/\/+$/, '');
    if (!/^https?:\/\/[^\s/]+/.test(clean)) {
      return { ok: false, error: "Scrivi l'indirizzo completo, per esempio http://192.168.1.10:8080" };
    }
    writeSettings({ onda_url: clean });
    return { ok: true };
  });
  ipcMain.handle('onda-check-pin', (_e, pin: string) => checkPin(pin));
  ipcMain.handle('onda-brand', () => brand());
  ipcMain.handle('onda-pin-required', () => pinRequired());
  // zone a comparsa delle composizioni (Onda 0.102.0): le esegue il regista nel renderer (onda/director.ts)
  ipcMain.handle('onda-composition', () => readSettings().composition ?? null);
  ipcMain.on('onda-touch-event', (_e, name: string) => buttonEvent(String(name || '').slice(0, 80)));
  ipcMain.on('onda-timed-play', (_e, r: any) => addTimedPlay(r));
  ipcMain.on('onda-cover-span', (_e, r: any) => addCoverSpan(r));
  ipcMain.handle('onda-identify', () => identify());
  ipcMain.handle('onda-quit', (_e, pin: string) => {
    if (!checkPin(pin)) {
      return false;
    }
    allowQuit = true;
    app.quit();
    return true;
  });
  // riavvio del player da un pulsante o da una gesta (Onda 0.129.0): con il PIN, come la chiusura
  ipcMain.handle('onda-restart', (_e, pin: string) => {
    if (!checkPin(pin)) {
      return false;
    }
    console.log('[ONDA] Riavvio del player chiesto dallo schermo (PIN controllato)');
    allowQuit = true;
    app.relaunch();
    app.quit();
    return true;
  });
  // spegnimento del sistema: il player si chiude senza PIN
  powerMonitor.on('shutdown', () => { allowQuit = true; });
  app.on('before-quit', () => { /* app.quit() chiamato da noi o dal sistema */ });
  screen.on('display-added', () => { void hello(); });
}

/** Da chiamare sulla finestra principale: con un PIN impostato non si chiude con Alt+F4. */
export function guardWindow(win: BrowserWindow) {
  win.on('close', (e) => {
    if (pinRequired() && !allowQuit) {
      console.log('[ONDA] Chiusura bloccata: serve il PIN (pannello di configurazione › Chiudi il player)');
      e.preventDefault();
    }
  });
  (win as any).on('session-end', () => { allowQuit = true; });     // Windows: disconnessione o spegnimento
}
