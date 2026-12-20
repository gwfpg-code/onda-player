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
 */
import { session } from 'electron';
import { isIP } from 'net';

const PLAYER_ORIGINS = new Set(['http://localhost:9696', 'http://127.0.0.1:9696', 'http://[::1]:9696']);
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
    let frameUrl = '';
    try {
      frameUrl = details.frame?.url || '';
    } catch {
      frameUrl = '';                                         // frame già chiuso
    }
    if (!frameUrl) {
      return callback({});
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
