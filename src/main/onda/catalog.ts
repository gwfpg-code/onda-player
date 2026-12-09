/*
 * Onda Player - catalogo prodotti e scheda prodotto (AGPLv3, come il progetto originale).
 *
 * Con il catalogo attivo per il cliente, il pacchetto regole di Onda ha "catalog": {version, url}. Quando la
 * versione cambia il player scarica il catalogo della sua sede (onda-catalog-1: articoli, prezzi della sede, schede,
 * tema), le foto e il codice che disegna la scheda (product-card.js e .css di Onda), e tiene tutto in
 * <dati>/onda/catalog: lo scanner trova l'articolo e la scheda compare anche senza rete.
 *
 * La scheda è una pagina del server interno (http://127.0.0.1:9696/onda/product?app=<id>), messa da Onda nel layout
 * di reazione come widget pagina web: legge l'ultimo articolo letto (/onda/product.json) e si aggiorna da sola a
 * ogni nuova lettura, senza tornare al loop.
 */
import { createHash } from 'crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'fs';
import { join } from 'path';
import scannerSource from './onda-scanner.js?raw';
import { dataDir } from './onda';
import { deviceIdentity, ondaUrl } from './provision';

let Scanner: any = null;
let catalog: any = null;           // pacchetto onda-catalog-1
let syncing: string | null = null;
let current = { seq: 0, code: '', product: null as any, at: 0 };
let contactAt = 0;                 // ultimo messaggio da Onda: la scheda avvisa se i prezzi potrebbero essere vecchi

/** Messaggio arrivato da Onda (events.ts): il catalogo in cache è confermato attuale. */
export function noteContact(t: number) {
  contactAt = t;
}

/** Impostazioni dello scanner (Onda › Catalogo › Scanner): prefisso, suffisso, tasti tutti allo scanner. */
export function scannerOptions(): any {
  return catalog?.scanner || {};
}

/** onda-scanner.js è UMD, copiato identico da Onda: lo valuto dal testo, come onda-reactions.js. */
export function scannerLib(): any {
  if (!Scanner) {
    const m: any = { exports: {} };
    // eslint-disable-next-line no-new-func
    new Function('module', 'exports', scannerSource)(m, m.exports);
    Scanner = m.exports;
  }
  return Scanner;
}

export function catalogDir(): string {
  return join(dataDir(), 'onda', 'catalog');
}

function imgDir(): string {
  return join(catalogDir(), 'img');
}

/** All'avvio: l'ultimo catalogo scaricato (vale anche senza rete). */
export function initCatalog() {
  try {
    const f = join(catalogDir(), 'catalog.json');
    if (existsSync(f)) {
      catalog = JSON.parse(readFileSync(f, 'utf-8'));
      console.log(`[ONDA] Catalogo: ${catalog.products?.length || 0} articoli (versione ${catalog.version}) dalla cache`);
    }
  } catch (e) {
    console.warn('[ONDA] Catalogo salvato non leggibile', e);
  }
}

export function catalogInfo() {
  return catalog ? { version: catalog.version, products: catalog.products?.length || 0 } : null;
}

function headers() {
  const id = deviceIdentity();
  return { 'X-Onda-Hardware-Key': id.hardwareKey, 'X-Onda-Secret': id.secret };
}

function extOf(type: string): string {
  return /png/.test(type) ? 'png' : /webp/.test(type) ? 'webp' : /gif/.test(type) ? 'gif' : 'jpg';
}

/** Pacchetto regole arrivato: se la versione del catalogo è cambiata lo riscarico (in sottofondo). */
export function syncCatalog(ref: any) {
  if (ref?.version && ref.version === catalog?.version) {
    contactAt = Date.now();
  }
  if (!ref?.version || !ref?.url || ref.version === catalog?.version || syncing === ref.version) {
    return;
  }
  syncing = ref.version;
  void download(ref).finally(() => { syncing = null; });
}

async function download(ref: any) {
  const base = ondaUrl();
  if (!base) {
    return;
  }
  try {
    // aggiornamento incrementale: con un catalogo di questa versione di Onda (articoli con "id") arrivano solo gli
    // articoli cambiati dopo la versione che ho; se Onda non la ricorda più manda tutto
    const inc = catalog?.products && (!catalog.products.length || catalog.products[0].id);
    const url = `${base}${ref.url}${inc ? `?since=${encodeURIComponent(catalog.version)}` : ''}`;
    const res = await fetch(url, { headers: headers(), signal: AbortSignal.timeout(30000) });
    if (!res.ok) {
      throw new Error(`Onda ha risposto ${res.status}`);
    }
    let next: any = await res.json();
    const delta = !!(next.delta && catalog && next.base === catalog.version);
    if (delta) {
      const gone = new Set<string>(next.removed || []);
      const fresh = new Set<string>((next.products || []).map((p: any) => p.id));
      next = { ...next, products: [...catalog.products.filter((p: any) => !gone.has(p.id) && !fresh.has(p.id)),
        ...(next.products || [])] };
      delete next.delta;
      delete next.removed;
      delete next.base;
    }
    mkdirSync(imgDir(), { recursive: true });
    // codice e stile della scheda, dalla stessa versione di Onda
    for (const [rel, name] of [['/static/js/product-card.js', 'product-card.js'], ['/static/css/product-card.css', 'product-card.css']]) {
      const r = await fetch(`${base}${rel}`, { signal: AbortSignal.timeout(30000) });
      if (r.ok) {
        writeFileSync(join(catalogDir(), name), Buffer.from(await r.arrayBuffer()));
      }
    }
    // foto: solo quelle che mancano; quelle non più usate si tolgono
    const keep = new Set<string>();
    let failed = 0;
    for (const p of next.products || []) {
      if (!p.image?.id || !p.image?.url) {
        continue;
      }
      const have = readdirSync(imgDir()).find((f) => f.startsWith(`${p.image.id}.`));
      if (have) {
        keep.add(have);
        p.image.file = have;
        continue;
      }
      try {
        const r = await fetch(`${base}${p.image.url}`, { signal: AbortSignal.timeout(60000) });
        if (!r.ok) {
          throw new Error(`${r.status}`);
        }
        const file = `${p.image.id}.${extOf(r.headers.get('content-type') || '')}`;
        writeFileSync(join(imgDir(), file), Buffer.from(await r.arrayBuffer()));
        keep.add(file);
        p.image.file = file;
      } catch {
        failed += 1;
      }
    }
    for (const f of readdirSync(imgDir())) {
      if (!keep.has(f)) {
        try { unlinkSync(join(imgDir(), f)); } catch { /* in uso */ }
      }
    }
    next.verified_at = Date.now();
    const tmp = join(catalogDir(), 'catalog.json.tmp');
    writeFileSync(tmp, JSON.stringify(next));
    renameSync(tmp, join(catalogDir(), 'catalog.json'));
    catalog = next;
    console.log(`[ONDA] Catalogo aggiornato${delta ? ' (solo le modifiche)' : ''}: ${next.products?.length || 0} articoli (versione ${next.version})` +
      (failed ? `, ${failed} foto non scaricate` : ''));
  } catch (e: any) {
    console.warn(`[ONDA] Catalogo non scaricato (riprovo al prossimo pacchetto regole): ${e?.message || e}`);
  }
}

/** Data di oggi nel fuso della sede ("AAAA-MM-GG"), per la validità degli articoli. */
function today(timezone?: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: timezone || undefined, year: 'numeric', month: '2-digit',
      day: '2-digit' }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

/** Codice letto: articolo dal catalogo (o null) e dati dell'evento barcode.scanned per Onda. Un codice non trovato
 *  non va mai a Onda in chiaro: solo l'impronta (come catalog.code_hash di Onda). */
export function scanned(raw: string, timezone?: string): { product: any; data: Record<string, string> } {
  const S = scannerLib();
  const code = S.normalize(raw);
  const product = S.lookup(catalog, code, today(timezone));
  current = { seq: current.seq + 1, code, product, at: Date.now() };
  if (product) {
    return { product, data: { code, product: product.sku, name: `${product.name}`.slice(0, 200), found: 'sì' } };
  }
  return { product: null, data: { code_hash: createHash('sha256').update(code).digest('hex').slice(0, 16), found: 'no' } };
}

/** Codice arrivato da Onda (prova "Manda allo schermo", scanner su webhook): la scheda mostra l'articolo; Onda
 *  manda i codici non trovati solo come impronta, e allora la scheda dice "non disponibile". */
export function noteRemoteScan(data: any, timezone?: string) {
  if (data?.code) {
    scanned(`${data.code}`, timezone);
  } else if (data?.found === 'no') {
    current = { seq: current.seq + 1, code: '', product: null, at: Date.now() };
  }
}

// --------------------------------------------------------------------------
// Pagina locale della scheda (server interno, porta 9696)
// --------------------------------------------------------------------------
export function productPage(): string {
  return `<!doctype html><html class="pc-page"><head><meta charset="utf-8"><title>Scheda prodotto</title>
<link rel="stylesheet" href="/onda/product-card.css"><style id="theme"></style></head>
<body><div class="pc-root" id="pc"></div>
<script src="/onda/product-card.js"></script>
<script>
(function () {
  var app = new URLSearchParams(location.search).get("app") || "", seq = -1, data = null, el = document.getElementById("pc");
  function draw() {
    if (!data || !window.OndaProductCard) { return; }
    var p = data.product, img = p && p.image && p.image.file ? "/onda/catalog/img/" + encodeURIComponent(p.image.file) : "";
    var notice = p && window.OndaProductCard.staleNotice ? window.OndaProductCard.staleNotice(data.verified_at, data.stale_hours) : "";
    window.OndaProductCard.render(el, { product: p, card: data.card || {}, imageUrl: img, notice: notice,
      waiting: data.seq === 0 ? "Avvicina il prodotto allo scanner" : "" });
  }
  function poll() {
    fetch("/onda/product.json?app=" + encodeURIComponent(app), { cache: "no-store" }).then(function (r) { return r.json(); })
      .then(function (d) {
        if (d.theme) { document.getElementById("theme").textContent = ":root{" + d.theme + "}"; }
        if (d.seq !== seq) { seq = d.seq; data = d; draw(); }
      }).catch(function () {}).then(function () { setTimeout(poll, 250); });
  }
  window.addEventListener("resize", draw);
  poll();
}());
</script></body></html>`;
}

/** Stato per la pagina: ultimo articolo letto, impostazioni della scheda (app), tema del cliente. */
export function productState(appId: string) {
  return { seq: current.seq, code: current.code, product: current.product, at: current.at,
    card: (catalog?.cards || {})[appId] || {}, theme: catalog?.theme?.css || '',
    verified_at: Math.max(contactAt, catalog?.verified_at || 0), stale_hours: catalog?.scanner?.stale_hours || 0 };
}

/** File della scheda e foto in cache (nomi controllati: niente percorsi). */
export function catalogFile(name: string): string | null {
  if (/^product-card\.(js|css)$/.test(name)) {
    const f = join(catalogDir(), name);
    return existsSync(f) ? f : null;
  }
  return null;
}

export function catalogImage(file: string): string | null {
  if (!/^[0-9a-f-]{36}\.(jpg|png|webp|gif)$/.test(file)) {
    return null;
  }
  const f = join(imgDir(), file);
  return existsSync(f) ? f : null;
}
