/*
 * Onda Player - scanner di codici a barre USB in modalità tastiera (AGPLv3, come il progetto originale).
 *
 * Lo scanner "scrive" il codice come una tastiera, molto più veloce di una persona, e chiude con Invio. Il player
 * guarda i tasti che arrivano alla sua finestra (before-input-event, anche dentro i widget) e riconosce la raffica
 * con onda-scanner.js (lo stesso di Onda): dal secondo tasto veloce in poi i tasti non arrivano allo schermo; con
 * "Tutti i tasti allo scanner" (Onda › Catalogo › Scanner, di serie) nessun tasto stampabile né Invio, nemmeno il
 * primo. Prefisso e suffisso dello scanner si tolgono prima della ricerca.
 * Per ogni codice: articolo dal catalogo in cache, evento barcode.scanned della fonte "Scanner" eseguito subito
 * dalle regole in memoria (anche senza Internet) e riferito a Onda per il registro.
 * Serve una fonte con il tipo barcode.scanned che valga per questo schermo (Onda › Eventi › Fonti › Scanner).
 */
import { randomBytes } from 'crypto';
import { BrowserWindow } from 'electron';
import { scannerLib, scannerOptions, scanned } from './catalog';
import { currentPackage, executeLocal } from './events';

let detector: any = null;
let detectorFor = '';              // impostazioni con cui è stato creato (cambiano con il catalogo)
let warned = false;

export function attachScanner(win: BrowserWindow) {
  win.webContents.on('before-input-event', scannerKey);
}

/** Tasti di una vista del player (anche la pagina dello schermo touch): la raffica dello scanner diventa un codice. */
export function scannerKey(event: Electron.Event, input: Electron.Input) {
  if (input.type !== 'keyDown' || input.control || input.alt || input.meta) {
    return;
  }
  const opts = scannerOptions();
  const key = JSON.stringify(opts);
  if (!detector || key !== detectorFor) {
    detector = new (scannerLib().ScanDetector)(opts);
    detectorFor = key;
  }
  const r = detector.feed(input.key, Date.now());
  if (r.swallow) {
    event.preventDefault();
  }
  if (r.code) {
    onCode(r.code);
  }
}

/** Un codice letto (anche dalla prova in Onda): scheda e regole. */
export function onCode(raw: string) {
  const pkg = currentPackage();
  const { product, data } = scanned(raw, pkg?.timezone);
  const src = (pkg?.sources || []).find((s: any) => !s.types?.length || s.types.includes('barcode.scanned'));
  console.log(`[ONDA] Scanner: ${product ? `${product.sku} ${product.name}` : 'codice non nel catalogo'}`);
  if (!src) {
    if (!warned) {
      console.warn('[ONDA] Scanner: nessuna fonte per barcode.scanned su questo schermo (Onda › Eventi › Fonti › Scanner)');
      warned = true;
    }
    return;
  }
  const d = executeLocal(src.id, 'scanner', { id: `scan-${Date.now()}-${randomBytes(3).toString('hex')}`,
    type: 'barcode.scanned', data });
  console.log(`[ONDA] Scanner: evento barcode.scanned → ${d.result}${d.detail ? ` (${d.detail})` : ''}`);
}
