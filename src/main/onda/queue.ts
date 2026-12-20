/*
 * Onda Player - server della coda della sede (AGPLv3, come il progetto originale).
 *
 * Quando in Onda (Gestione code › sede › Server) si sceglie questo schermo come server della coda, l'hello porta
 * config.queue_server: versione, dimensione e impronta SHA-256 del pacchetto, identità del server (chiave e segreto,
 * già abbinati alla sede) e porta. Il player:
 *   1. scarica il pacchetto da Onda (GET <onda>/api/player/queue/file, con la sua chiave hardware e il suo segreto),
 *      controlla dimensione e impronta e lo estrae in <dati>/onda/coda/app/<versione>/;
 *   2. scrive l'identità in <dati>/onda/coda/data/identity.json;
 *   3. lo avvia come processo figlio di Electron (utilityProcess: lo stesso Node del player, con node:sqlite) e lo
 *      riavvia se si ferma, con attese crescenti.
 * Il programma del server della coda non fa parte di Onda Player: lo distribuisce Onda solo a questo player.
 *
 * Senza rete il server della coda deve continuare: l'ultima proposta resta in <dati>/onda/coda/offer.json e all'avvio
 * il player riparte da lì, senza aspettare Onda. Se Onda non manda più la proposta (schermo tolto, server ritirato,
 * licenza senza gestione code) il player lo ferma. Lo stato va a Onda nell'hello (queue_server).
 * Registro del player: righe "[ONDA] Server della coda: …".
 */
import { app, utilityProcess, UtilityProcess } from 'electron';
import { createHash } from 'crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'fs';
import { dirname, join, resolve, sep } from 'path';
import { unzipSync } from 'fflate';
import { dataDir } from './onda';

export type QueueOffer = { version: string; size: number; sha256: string; key: string; secret: string; port: number };
type State = 'downloading' | 'starting' | 'running' | 'stopped' | 'failed';
type Report = { state: State; version: string; error?: string };

const MAX_SIZE = 200 * 1024 * 1024;
let offer: QueueOffer | null = null;
let base = '';
let headers: Record<string, string> = {};
let child: UtilityProcess | null = null;
let stopping = false;
let busy = false;
let report: Report | undefined;
let lastError = '';
let failures = 0;
let retryTimer: NodeJS.Timeout | null = null;
let quitHooked = false;

const root = () => join(dataDir(), 'onda', 'coda');
const appDir = (v: string) => join(root(), 'app', v);
const offerFile = () => join(root(), 'offer.json');
const log = (m: string) => console.log(`[ONDA] Server della coda: ${m}`);

/** Stato da riferire a Onda nell'hello (niente se questo player non fa da server della coda). */
export function queueReport(): Report | undefined {
  return offer ? report : undefined;
}

function valid(o: any): o is QueueOffer {
  return !!o && typeof o === 'object' && /^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(`${o.version}`) &&
    /^[0-9a-f]{64}$/.test(`${o.sha256}`) && Number.isInteger(o.size) && o.size > 0 && o.size <= MAX_SIZE &&
    /^[A-Za-z0-9_-]{8,80}$/.test(`${o.key}`) && typeof o.secret === 'string' && o.secret.length >= 24 &&
    Number.isInteger(o.port) && o.port >= 1024 && o.port <= 65535;
}

function same(a: QueueOffer | null, b: QueueOffer): boolean {
  return !!a && a.version === b.version && a.sha256 === b.sha256 && a.key === b.key && a.secret === b.secret &&
    a.port === b.port;
}

function installed(o: QueueOffer): boolean {
  try {
    return readFileSync(join(appDir(o.version), '.sha256'), 'utf-8').trim() === o.sha256 &&
      existsSync(join(appDir(o.version), 'dist', 'src', 'main.js'));
  } catch {
    return false;
  }
}

/** Scarica, controlla ed estrae il pacchetto; toglie le versioni vecchie. */
async function install(o: QueueOffer): Promise<void> {
  report = { state: 'downloading', version: o.version };
  log(`scarico la ${o.version} (${Math.round(o.size / 1048576)} MB)`);
  const res = await fetch(`${base}/api/player/queue/file`, { headers, signal: AbortSignal.timeout(15 * 60 * 1000) });
  if (!res.ok) {
    throw new Error(`Onda ha risposto ${res.status}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length !== o.size || createHash('sha256').update(buf).digest('hex') !== o.sha256) {
    throw new Error('file scaricato diverso da quello annunciato');
  }
  const files = unzipSync(new Uint8Array(buf));
  const dest = appDir(o.version);
  const part = `${dest}.part`;
  rmSync(part, { recursive: true, force: true });
  mkdirSync(part, { recursive: true });
  const top = resolve(part);
  for (const [name, data] of Object.entries(files)) {
    if (name.endsWith('/')) {
      continue;
    }
    const target = resolve(part, name);
    if (!target.startsWith(top + sep)) {               // niente percorsi fuori dalla cartella
      throw new Error(`pacchetto non valido (${name.slice(0, 60)})`);
    }
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, data);
  }
  if (!existsSync(join(part, 'dist', 'src', 'main.js'))) {
    throw new Error('pacchetto senza dist/src/main.js');
  }
  writeFileSync(join(part, '.sha256'), o.sha256);
  rmSync(dest, { recursive: true, force: true });
  renameSync(part, dest);
  for (const d of readdirSync(join(root(), 'app'))) {
    if (d !== o.version) {
      rmSync(join(root(), 'app', d), { recursive: true, force: true });
    }
  }
}

function writeIdentity(o: QueueOffer) {
  const dir = join(root(), 'data');
  mkdirSync(dir, { recursive: true });
  const f = join(dir, 'identity.json');
  const want = JSON.stringify({ hardware_key: o.key, secret: o.secret });
  try {
    if (readFileSync(f, 'utf-8') === want) {
      return;
    }
  } catch { /* non c'era */ }
  writeFileSync(f, want, { mode: 0o600 });
}

function stopChild(): Promise<void> {
  const c = child;
  if (!c) {
    return Promise.resolve();
  }
  stopping = true;
  return new Promise((done) => {
    const t = setTimeout(() => { stopping = false; done(); }, 5000);
    c.once('exit', () => { clearTimeout(t); stopping = false; done(); });
    c.kill();
  });
}

async function waitHealthy(o: QueueOffer, c: UtilityProcess) {
  for (let i = 0; i < 20 && child === c; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    try {
      const r = await fetch(`http://127.0.0.1:${o.port}/healthz`, { signal: AbortSignal.timeout(3000) });
      const j: any = await r.json();
      if (r.ok && j.ok && child === c) {
        report = { state: 'running', version: `${j.version || o.version}` };
        failures = 0;
        log(`in funzione sulla porta ${o.port}`);
        return;
      }
    } catch { /* non ancora */ }
  }
}

function start(o: QueueOffer) {
  const main = join(appDir(o.version), 'dist', 'src', 'main.js');
  const data = join(root(), 'data');
  lastError = '';
  report = { state: 'starting', version: o.version };
  const c = utilityProcess.fork(main, ['--onda', base, '--data', data, '--port', `${o.port}`], {
    stdio: 'pipe', serviceName: 'Onda Coda',
    env: { ...process.env, ONDA_URL: base, ONDA_CODA_DATA: data, ONDA_CODA_PORT: `${o.port}` },
  });
  child = c;
  c.stdout?.on('data', (d: Buffer) => `${d}`.split('\n').filter(Boolean).forEach((l) => log(l.slice(0, 300))));
  c.stderr?.on('data', (d: Buffer) => {
    const lines = `${d}`.split('\n').map((l) => l.trim()).filter(Boolean);
    lines.forEach((l) => console.warn(`[ONDA] Server della coda: ${l.slice(0, 300)}`));
    const err = lines.find((l) => /Error|EADDRINUSE|ERR_/.test(l));
    if (err) {
      lastError = /EADDRINUSE/.test(err) ? `porta ${o.port} già usata da un altro programma` : err.slice(0, 200);
    }
  });
  c.on('spawn', () => void waitHealthy(o, c));
  c.on('exit', (code) => {
    if (child !== c) {
      return;
    }
    child = null;
    if (stopping || !offer) {
      return;
    }
    failures++;
    const wait = Math.min(5 * 60, 5 * 2 ** Math.min(failures, 6));
    report = { state: 'failed', version: o.version, error: lastError || `si è fermato (codice ${code})` };
    log(`si è fermato (codice ${code}${lastError ? `, ${lastError}` : ''}): riprovo tra ${wait} secondi`);
    retryTimer = setTimeout(() => { retryTimer = null; if (offer) void ensure(offer); }, wait * 1000);
  });
  if (!quitHooked) {
    quitHooked = true;
    app.on('will-quit', () => { stopping = true; child?.kill(); });
  }
}

async function ensure(o: QueueOffer) {
  if (busy) {
    return;
  }
  busy = true;
  try {
    if (!installed(o)) {
      await install(o);
    }
    writeIdentity(o);
    if (child) {
      await stopChild();
    }
    if (offer && same(offer, o)) {
      start(o);
    }
  } catch (e: any) {
    report = { state: 'failed', version: o.version, error: `${e?.message || e}`.slice(0, 200) };
    log(`non avviato: ${report.error}`);
    failures++;
    if (!retryTimer) {
      retryTimer = setTimeout(() => { retryTimer = null; if (offer) void ensure(offer); }, 5 * 60 * 1000);
    }
  } finally {
    busy = false;
  }
}

async function stopAll() {
  offer = null;
  report = undefined;
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
  try { rmSync(offerFile(), { force: true }); } catch { /* già tolto */ }
  if (child) {
    log('Onda non lo chiede più: lo fermo');
    await stopChild();
  }
}

/** Dalla configurazione ricevuta con l'hello: avvia, aggiorna o ferma il server della coda. */
export async function handleQueueServer(ondaBase: string, hdrs: Record<string, string>, o: unknown) {
  base = ondaBase.replace(/\/+$/, '');
  headers = hdrs;
  if (!valid(o)) {
    if (offer || child) {
      await stopAll();
    }
    return;
  }
  const changed = !same(offer, o);
  offer = o;
  if (changed) {
    mkdirSync(root(), { recursive: true });
    writeFileSync(offerFile(), JSON.stringify({ ...o, base }), { mode: 0o600 });
    failures = 0;
  }
  if (changed || (!child && !busy && !retryTimer)) {
    await ensure(o);
  }
}

/** All'avvio del player: riparte con l'ultima proposta, anche senza rete (poi l'hello conferma o ferma). */
export function startSavedQueueServer(hdrs: Record<string, string>) {
  try {
    const saved: any = JSON.parse(readFileSync(offerFile(), 'utf-8'));
    const savedBase = `${saved?.base || ''}`;
    if (valid(saved) && /^https?:\/\//.test(savedBase) && installed(saved)) {
      base = savedBase;
      headers = hdrs;
      offer = saved;
      log(`riparto con la ${saved.version}`);
      void ensure(saved);
    }
  } catch { /* nessun server della coda su questo player */ }
}
