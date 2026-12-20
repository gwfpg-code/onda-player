/*
 * Onda Player - regista delle composizioni: zone a comparsa (AGPLv3, come il progetto originale).
 *
 * Onda 0.102.0 pubblica le composizioni con una regione per zona, comprese le zone «a comparsa», e manda nella
 * configurazione del player (contatto periodico, conservata anche senza rete) la descrizione delle zone:
 *   {layout_id, zones: [{id, kind, rect, show, z}]}   z = zIndex della regione nel layout (posizione della zona).
 * Qui il renderer trova le regioni del layout in onda (XLR: contenitore "L<layout>-<n>", regioni "R-<id>-<n>" con
 * lo z-index e il rettangolo della regione: si riconoscono da questi, vedi regions()) e decide con onda-director.js, copia IDENTICA di backend/app/static/js/onda-director.js
 * di Onda (lo stesso codice di Onda Player Web), quali zone si vedono e dove sta la principale. Le animazioni sono
 * trasformazioni CSS (scorrimento, dissolvenza, zoom; la principale si rimpicciolisce con scale), senza ridimensionare
 * davvero i video. Una regione appena creata da XLR (nuovo giro del layout) prende subito lo stato giusto
 * (MutationObserver), così una zona nascosta non lampeggia.
 */
import directorSource from './onda-director.js?raw';

type Rect = { left: number; top: number; width: number; height: number };
type Zone = { id: string; kind: string; rect: Rect; show?: any; z: number };
type Conf = { layout_id?: number; zones: Zone[] } | null;

const CONF_MS = 30 * 1000;
let Dir: any = null;
let conf: Conf = null;
let timer: number | undefined;
let lastState: any = null;

function lib() {
  if (!Dir) {
    const module: any = { exports: {} };
    // UMD: con "module" definito si registra in module.exports (come onda-reactions.js nel processo principale)
    new Function('module', 'exports', directorSource)(module, module.exports);
    Dir = module.exports;
  }
  return Dir;
}

/** Regioni della composizione nei layout in onda: [zona, elemento]. Una regione è di una zona se ha il suo z-index
 * e lo stesso rettangolo (in frazioni del contenitore del layout, entro l'1%): così le si ritrova anche subito dopo
 * una nuova pubblicazione, quando il numero del layout è cambiato e la configurazione non è ancora arrivata. */
function regions(): Array<[Zone, HTMLElement]> {
  const out: Array<[Zone, HTMLElement]> = [];
  if (!conf) {
    return out;
  }
  document.querySelectorAll<HTMLElement>('[id^="L"] [id^="R-"]').forEach((el) => {
    const box = el.parentElement;
    const W = box?.offsetWidth || 0;
    const H = box?.offsetHeight || 0;
    if (!W || !H) {
      return;
    }
    const z = parseInt(el.style.zIndex || '0', 10);
    const r = { left: parseFloat(el.style.left) / W, top: parseFloat(el.style.top) / H,
      width: parseFloat(el.style.width) / W, height: parseFloat(el.style.height) / H };
    const zone = conf!.zones.find((q) => q.z === z && Math.abs(q.rect.left - r.left) < 0.01 &&
      Math.abs(q.rect.top - r.top) < 0.01 && Math.abs(q.rect.width - r.width) < 0.01 &&
      Math.abs(q.rect.height - r.height) < 0.01);
    if (zone) {
      out.push([zone, el]);
    }
  });
  return out;
}

function setStyle(el: HTMLElement, transform: string, opacity: string, animate: boolean) {
  const t = animate ? `transform ${lib().DURATION_MS}ms ease, opacity ${lib().DURATION_MS}ms ease` : 'none';
  if (el.style.transition !== t) {
    el.style.transition = t;
  }
  if (el.style.transform !== transform) {
    el.style.transform = transform;
  }
  if (el.style.opacity !== opacity) {
    el.style.opacity = opacity;
  }
}

/** Applica lo stato alle regioni; animate=false per le regioni appena create (niente lampi). */
function apply(animate: boolean) {
  if (!conf || !conf.zones.length) {
    return;
  }
  const D = lib();
  const st = lastState || D.state(conf.zones, new Date());
  const main = conf.zones.find((z) => z.kind === 'main');
  for (const [z, el] of regions()) {
    const fresh = el.dataset.ondaZone !== z.id;
    el.dataset.ondaZone = z.id;
    if (z.kind === 'main') {
      const t = D.transform(main!.rect, st.main);
      el.style.transformOrigin = '0 0';
      const css = t.scale === 1 && !t.x && !t.y ? '' :
        `translate(${(t.x / main!.rect.width) * 100}%, ${(t.y / main!.rect.height) * 100}%) scale(${t.scale})`;
      setStyle(el, css, '', animate && !fresh);
      continue;
    }
    if (D.show(z).mode !== 'timed') {
      continue;
    }
    const vis = st.zones[z.id]?.visible;
    const h = D.hidden(z);
    setStyle(el, vis ? '' : (h.transform === 'none' ? '' : h.transform), vis ? '1' : String(h.opacity), animate && !fresh);
  }
}

function tick() {
  window.clearTimeout(timer);
  if (!conf || !conf.zones.length) {
    lastState = null;
    return;
  }
  lastState = lib().state(conf.zones, new Date());
  apply(true);
  timer = window.setTimeout(tick, lastState.next);
}

async function loadConf() {
  try {
    const c = await (window as any).ondaAPI?.composition();
    const next: Conf = c && Array.isArray(c.zones) && c.zones.length ? c : null;
    if (JSON.stringify(next) !== JSON.stringify(conf)) {
      conf = next;
      console.log(`[ONDA] Composizione: ${conf ? `${conf.zones.length} zone` : 'nessuna zona a comparsa'}`);
      tick();
    }
  } catch {
    // configurazione non leggibile: resta quella di prima
  }
}

export function initDirector() {
  if (!(window as any).ondaAPI) {
    return;
  }
  void loadConf();
  window.setInterval(() => { void loadConf(); }, CONF_MS);
  // nuove regioni (layout ricaricato, nuovo giro): stato subito, senza animazione
  new MutationObserver((muts) => {
    if (conf && muts.some((m) => m.addedNodes.length)) {
      apply(false);
    }
  }).observe(document.body, { childList: true, subtree: true });
}
