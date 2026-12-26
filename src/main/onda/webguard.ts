/*
 * Onda Player - protezione delle pagine web esterne mostrate nei contenuti (AGPLv3, come il progetto originale).
 *
 * La finestra del player (renderer da file://) mostra layout e widget dal server interno (http://localhost:9696) e,
 * nei widget «pagina web», pagine di siti esterni in un iframe. Dalla 4.0.13-onda.32:
 *   1. la finestra ha webSecurity acceso (prima era spento, come nel player di Xibo): una pagina esterna non può
 *      leggere la pagina del player né le risposte di altri siti senza CORS;
 *   2. il server interno risponde con CORS solo alle pagine del player (file:// e http://localhost:9696), non a
 *      tutti come prima (express.ts);
 *   3. qui: le richieste che partono da un frame di un sito esterno verso il server interno o le porte locali
 *      (localhost, 127.0.0.1, ::1) si bloccano; quelle da un sito pubblico verso la rete della sede (indirizzi
 *      privati: router, stampanti, NAS) anche, come la «Private Network Access» dei browser. Una pagina della rete
 *      della sede (es. il monitor della coda, http://192.168.1.20:9710/sala) può chiamare la rete della sede.
 * Registro: righe "[ONDA] Pagina esterna: richiesta bloccata …" (una per indirizzo, non a ogni ripetizione).
 *
 * Dalla 4.0.13-onda.35 (installFrameGuards, sulla finestra del player):
 *   4. permessi solo alle pagine del player: la posizione (widget meteo e mappe) come prima, a una pagina esterna
 *      niente (prima la posizione la riceveva qualsiasi frame); anche i controlli (navigator.permissions) dicono no;
 *   5. la finestra resta sul player: una pagina esterna non può portarla altrove (top.location dopo un tocco sullo
 *      schermo touch, che vale come gesto dell'utente e supera il blocco di Chromium);
 *   6. niente download dalla finestra del player (un chiosco non ha dove salvarli) e niente <webview>.
 * Le pagine esterne girano già in processi separati (isolamento dei siti di Chromium): una pagina che si blocca in
 * un ciclo infinito non ferma il player (provato in Electron vero, test/onda/webguard-harness.cjs). Per questo non
 * servono viste separate come quelle dello schermo touch.
 */
import { filePort } from './output';
import { session, type Session, type WebContents } from 'electron';
import { isIP } from 'net';

// Multi display (Onda 0.131.0): il server interno di questa uscita (9696 + N - 1)
const PLAYER_ORIGINS = new Set(['localhost', '127.0.0.1', '[::1]'].map((h) => `http://${h}:${filePort()}`));
const logged = new Set<string>();

/** Origini a cui il server interno risponde con CORS (oltre a file://, che si presenta come "null"). */
export function playerOrigin(origin: string | undefined): boolean {
  return !origin || origin === 'null' || PLAYER_ORIGINS.has(origin) ||
    (!!process.env['ELECTRON_RENDERER_URL'] && origin === new URL(process.env['ELECTRON_RENDERER_URL']).origin);
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^\[|\]$/g, '').toLowerCase();
  } catch {
    return '';
  }
}

export function isLoopback(host: string): boolean {
  return host === 'localhost' || host.endsWith('.localhost') || host === '::1' || /^127\./.test(host) ||
    host === '0.0.0.0' || host === '::';
}

/** Indirizzo della rete locale (RFC 1918, link-local, CGNAT, ULA IPv6) o nome senza dominio / .local / .lan. */
export function isPrivate(host: string): boolean {
  if (!host) {
    return false;
  }
  const v = isIP(host);
  if (v === 4) {
    const [a, b] = host.split('.').map(Number);
    return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) ||
      (a === 100 && b >= 64 && b <= 127);
  }
  if (v === 6) {
    return /^f[cd]/.test(host) || /^fe[89ab]/.test(host);
  }
  return !host.includes('.') || /\.(local|lan|home|internal|intranet|corp)$/.test(host);
}

/** Frame del player (renderer, widget e pagine del server interno) o di un sito esterno? */
function fromPlayer(frameUrl: string): boolean {
  if (!frameUrl || frameUrl.startsWith('file:') || frameUrl.startsWith('about:') || frameUrl.startsWith('data:') ||
      frameUrl.startsWith('blob:') || frameUrl.startsWith('devtools:')) {
    return true;
  }
  try {
    return playerOrigin(new URL(frameUrl).origin);
  } catch {
    return false;
  }
}

type FrameLike = { url?: string; origin?: string; parent?: FrameLike | null } | null | undefined;

/** Indirizzo che conta per un frame (onda.35, quarta revisione): un frame about:srcdoc, about:blank, data: o blob:
 *  creato da una pagina esterna è della pagina esterna. Si usa l'origine del frame (blob: e srcdoc la ereditano) e,
 *  se è opaca ("null": data:, iframe con sandbox), quella del primo frame sopra con un'origine vera. Prima questi
 *  frame passavano per pagine del player e potevano chiamare il server interno. */
export function frameAddress(frame: FrameLike): string {
  let f = frame;
  for (let i = 0; f && i < 20; i++, f = f.parent) {
    let origin = '';
    let url = '';
    try {
      origin = f.origin || '';
      url = f.url || '';
    } catch {
      return '';                                           // frame già chiuso
    }
    if (origin && origin !== 'null') {
      return origin.startsWith('file:') ? 'file:///' : origin;
    }
    if (url && !/^(about|data|blob):/.test(url)) {
      return url;
    }
  }
  return '';
}

/** Decide una richiesta: null se passa, altrimenti il motivo del blocco. */
export function verdict(frameUrl: string, target: string): string | null {
  if (fromPlayer(frameUrl)) {
    return null;
  }
  const to = hostOf(target);
  if (isLoopback(to)) {
    return 'server interno del player o porte locali';
  }
  const from = hostOf(frameUrl);
  if (isPrivate(to) && !isPrivate(from) && !isLoopback(from)) {
    return 'rete della sede da un sito pubblico';
  }
  return null;
}

/** Da chiamare una volta, sulla sessione della finestra del player. */
export function installWebGuard(ses = session.defaultSession, webContentsId?: number) {
  ses.webRequest.onBeforeRequest((details, callback) => {
    if (webContentsId !== undefined && details.webContentsId !== webContentsId) {
      return callback({});
    }
    let frameUrl = details.frame ? frameAddress(details.frame as unknown as FrameLike) : '';
    if (!frameUrl) {
      // senza frame (worker di una pagina, o richieste del processo principale): decide chi l'ha chiesta, se si sa
      frameUrl = details.referrer || '';
      if (!frameUrl) {
        return callback({});
      }
    }
    const why = verdict(frameUrl, details.url);
    if (why) {
      const key = `${hostOf(frameUrl)} → ${hostOf(details.url)}`;
      if (!logged.has(key) && logged.size < 200) {
        logged.add(key);
        console.warn(`[ONDA] Pagina esterna: richiesta bloccata (${why}): ${key}`);
      }
      return callback({ cancel: true });
    }
    return callback({});
  });
}

/** Pagina del player (renderer, widget e pagine del server interno)? Per i permessi. */
export function isPlayerUrl(url: string): boolean {
  return fromPlayer(url || '');
}

/** Permesso chiesto da una pagina: alle pagine del player come prima (solo la posizione), alle esterne niente. */
/** La pagina della sorgente locale (capture.ts) del server interno di questa uscita: lei sola usa la videocamera. */
export function captureAllowed(permission: string, requestingUrl: string): boolean {
  if (permission !== 'media') {
    return false;
  }
  try {
    const u = new URL(requestingUrl);
    return u.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(u.hostname) &&
      Number(u.port) === filePort() && u.pathname === '/onda/capture';
  } catch {
    return false;
  }
}

export function permissionAllowed(permission: string, requestingUrl: string): boolean {
  if (captureAllowed(permission, requestingUrl)) {
    return true;
  }
  // about:, data: e blob: qui non si sa di chi sono (la richiesta non porta il frame): niente permessi
  return !!requestingUrl && !/^(about|data|blob):/.test(requestingUrl) && isPlayerUrl(requestingUrl) &&
    permission === 'geolocation';
}

/** Navigazione della finestra del player: resta sulla pagina del player (file:// o il server di sviluppo). */
export function topNavigationAllowed(url: string, rendererUrl = process.env['ELECTRON_RENDERER_URL'] || ''): boolean {
  if (url.startsWith('file:')) {
    return true;
  }
  if (rendererUrl) {
    try {
      return new URL(url).origin === new URL(rendererUrl).origin;
    } catch {
      return false;
    }
  }
  return false;
}

function note(key: string, msg: string) {
  if (!logged.has(key) && logged.size < 200) {
    logged.add(key);
    console.warn(msg);
  }
}

const guardedSessions = new WeakSet<Session>();
const guardedContents = new Set<number>();

/** Con la finestra del player, a ogni sua creazione (punti 4-6 in cima al file). */
export function installFrameGuards(wc: WebContents, ses: Session = wc.session) {
  guardedContents.add(wc.id);
  wc.once('destroyed', () => guardedContents.delete(wc.id));
  wc.on('will-navigate', (event) => {
    const url = (event as unknown as { url?: string }).url || '';
    if (!topNavigationAllowed(url)) {
      event.preventDefault();
      note(`nav:${hostOf(url)}`, `[ONDA] Pagina esterna: tentativo di portare via la finestra del player bloccato: ${hostOf(url)}`);
    }
  });
  wc.on('will-attach-webview', (event) => event.preventDefault());
  if (guardedSessions.has(ses)) {
    return;
  }
  guardedSessions.add(ses);
  ses.setPermissionRequestHandler((_wc, permission, callback, details) => {
    const url = (details as { requestingUrl?: string })?.requestingUrl || '';
    const ok = permissionAllowed(permission, url);
    if (!ok && !isPlayerUrl(url)) {
      note(`perm:${hostOf(url)}:${permission}`, `[ONDA] Pagina esterna: permesso negato (${permission}): ${hostOf(url)}`);
    }
    callback(ok);
  });
  // senza un gestore Electron approva tutti i controlli: per le pagine del player resta così
  ses.setPermissionCheckHandler((_wc, _permission, requestingOrigin) => !!requestingOrigin && isPlayerUrl(requestingOrigin));
  ses.on('will-download', (event, item, source) => {
    if (!source || guardedContents.has(source.id)) {
      event.preventDefault();
      note(`dl:${hostOf(item.getURL())}`, `[ONDA] Download dalla finestra del player bloccato: ${hostOf(item.getURL())}`);
    }
  });
}
