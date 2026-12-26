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
 *
 * Pulsantiera (Onda 0.105.0): le pagine dell'app «Pulsantiera» (da Onda: origin nella configurazione) mandano
 * {onda: "action", action, zone, event}; il regista apre e chiude le zone "manual" (Panel di onda-director.js), le
 * richiude dopo l'inattività e manda l'azione "event" alle regole come zona tocco (touch.zone, IPC onda-touch-event).
 * «Mostra un'app nella zona» (Onda 0.127.0): {action: "show", zone, url} con url /apps/<id>/show?… firmato da Onda;
 * la zona si apre con quella pagina (iframe sopra il contenuto della regione, dalla stessa origine di Onda) al posto del
 * suo contenuto, finché non si chiude.
 *
 * Contenuti obbligatori e report (Onda 0.127.0, come Onda Player Web): conf.widgets e conf.mandatory_widgets sono i
 * widget del loop e quelli della Direzione obbligatoria; una zona a tempo che deve comparire mentre è in onda un
 * contenuto obbligatorio aspetta la sua fine (il prossimo widget del loop che parte), senza far posto. Ogni comparsa di
 * una zona a tempo (inizio, secondi) va al processo principale (IPC onda-timed-play), che la riferisce a Onda
 * nell'hello: il motore non sa quando una zona si vede, Onda la conta nei report come contenuto a tempo.
 *
 * Giri del loop e fine del contenuto (Onda 0.129.0): una zona a tempo con show.laps compare quando il loop ricomincia
 * (riparte il primo widget di conf.widgets), ogni N giri; con show.end = "content" si chiude quando il suo contenuto
 * finisce: un video della regione arriva alla fine, o la pagina di un'app di Onda (testo scorrevole, social) manda
 * {onda: "ended"}. Conta solo mentre la zona si vede (un'app nascosta continua a girare nella sua regione).
 *
 * Gesture (Onda 0.106.0): conf.gestures [{gesture, action, target}]; strisce trasparenti lungo i bordi e negli angoli
 * sopra tutto (anche sopra le pagine web delle zone), riconoscimento con Gestures di onda-director.js; la gesta fa
 * l'azione di un pulsante della Pulsantiera. Al centro (Onda 0.129.0) doppio tocco e scorrimenti, senza strisce: i tocchi
 * che arrivano al documento nella parte centrale. Azione «player» (identify, settings, config, restart, quit): la fa il
 * renderer come la barra del player, con il PIN tranne «Identifica».
 */
import directorSource from './onda-director.js?raw';

type Rect = { left: number; top: number; width: number; height: number };
type Zone = { id: string; name?: string; kind: string; rect: Rect; show?: any; z: number; interactive?: boolean };
type Gesture = { gesture: string; action: string; target?: string };
type Conf = { layout_id?: number; origin?: string; zones: Zone[]; gestures?: Gesture[]; widgets?: number[];
  mandatory_widgets?: number[] } | null;

const CONF_MS = 30 * 1000;
let Dir: any = null;
let conf: Conf = null;
let timer: number | undefined;
let lastState: any = null;
let panel: any = null;                    // Pulsantiera (Onda 0.105.0): zone "manual" aperte dai pulsanti
let laps: any = null;                     // giri del loop e chiusure alla fine del contenuto (Onda 0.129.0)
let firstSeen = false;                    // partito almeno una volta il primo widget del loop
let loopSeq = 0;                          // widget del loop partiti (per riconoscere la fine di quello in onda)
let mandatoryOn = false;                  // in onda un contenuto della Direzione obbligatoria
let holdSeq: number | null = null;        // zone a tempo trattenute finché non finisce il contenuto obbligatorio
const visibleSince: Record<string, number> = {};   // zone a tempo visibili adesso: da quando (per i report)

/** Inizio e fine dei widget (renderer.ts, eventi di XLR): solo quelli del loop contano. */
export function noteWidget(phase: string, widgetId: number) {
  if (phase !== 'start' || !conf || !(conf.widgets || []).includes(widgetId)) {
    return;
  }
  loopSeq += 1;
  mandatoryOn = (conf.mandatory_widgets || []).includes(widgetId);
  if (widgetId === (conf.widgets || [])[0]) {       // riparte il primo: un giro in più (non la prima volta)
    if (firstSeen) {
      laps = laps || new (lib().Laps)();
      if (laps.lap(conf.zones, Date.now())) {
        tick();
      }
    }
    firstSeen = true;
  }
  if (holdSeq !== null) {
    tick();
  }
}

/** Comparse delle zone a tempo: inizio e fine, al processo principale per i report. */
function notePlays(st: any) {
  const now = Date.now();
  for (const z of conf?.zones || []) {
    if (lib().show(z).mode !== 'timed') {
      continue;
    }
    const vis = !!st.zones[z.id]?.visible;
    if (vis && !visibleSince[z.id]) {
      visibleSince[z.id] = now;
    } else if (!vis && visibleSince[z.id]) {
      const start = visibleSince[z.id];
      delete visibleSince[z.id];
      (window as any).ondaAPI?.timedPlay?.({ zone: z.id, start: new Date(start).toISOString(),
        seconds: Math.round((now - start) / 1000) });
    }
  }
}

/** Zona interattiva sopra la principale (Onda 0.131.0): intervallo al processo principale, per i «coperti». */
let coverSince = 0;
function noteCover(on: boolean) {
  const now = Date.now();
  if (on && !coverSince) {
    coverSince = now;
  } else if (!on && coverSince) {
    if (now - coverSince >= 1000) {
      (window as any).ondaAPI?.coverSpan?.({ start: new Date(coverSince).toISOString(), end: new Date(now).toISOString() });
    }
    coverSince = 0;
  }
}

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
  const st = lastState || D.state(conf.zones, new Date(), panel?.opened || {}, laps);
  const main = conf.zones.find((z) => z.kind === 'main');
  const found = regions();
  if (conf.zones.some((z) => z.interactive)) {
    // tocchi solo alle regioni da toccare: le altre (loop, zone a tempo, zone trasparenti delle reazioni sopra tutto,
    // con z-index 10 e 11) li lascerebbero cadere sul loro contenitore e la Pulsantiera sotto non li riceverebbe
    const touchable = new Set(found.filter(([z]) => z.interactive).map(([, el]) => el));
    const boxes = new Set(found.map(([, el]) => el.parentElement).filter((b): b is HTMLElement => !!b));
    boxes.forEach((box) => box.querySelectorAll<HTMLElement>(':scope > [id^="R-"]').forEach((r) => {
      const want = touchable.has(r) ? '' : 'none';
      if (r.style.pointerEvents !== want) {
        r.style.pointerEvents = want;
      }
    }));
  }
  for (const [z, el] of found) {
    const fresh = el.dataset.ondaZone !== z.id;
    el.dataset.ondaZone = z.id;
    if (z.interactive) {
      // il renderer di Xibo toglie i tocchi a tutti gli iframe: li ridò a Pulsantiera e zone aperte dai pulsanti
      el.querySelectorAll<HTMLIFrameElement>('iframe').forEach((f) => {
        if (f.style.pointerEvents !== 'auto') {
          f.style.pointerEvents = 'auto';
        }
      });
    }
    if (z.kind === 'main') {
      const t = D.transform(main!.rect, st.main);
      el.style.transformOrigin = '0 0';
      const css = t.scale === 1 && !t.x && !t.y ? '' :
        `translate(${(t.x / main!.rect.width) * 100}%, ${(t.y / main!.rect.height) * 100}%) scale(${t.scale})`;
      setStyle(el, css, '', animate && !fresh);
      continue;
    }
    if (D.show(z).mode === 'always') {
      continue;
    }
    const vis = st.zones[z.id]?.visible;
    const h = D.hidden(z);
    if (D.show(z).mode === 'manual' && !el.querySelector(':scope > .onda-zone-close')) {
      el.appendChild(closeButton(z.id));
    }
    if (D.show(z).mode === 'manual') {
      showApp(el, vis ? (panel?.shown?.[z.id] || '') : '');
    }
    setStyle(el, vis ? '' : (h.transform === 'none' ? '' : h.transform), vis ? '1' : String(h.opacity), animate && !fresh);
    el.style.pointerEvents = vis && z.interactive ? '' : 'none';   // nascosta (anche trasparente): niente tocchi
  }
}

function tick() {
  window.clearTimeout(timer);
  if (!conf || !conf.zones.length) {
    lastState = null;
    noteCover(false);
    return;
  }
  panel = panel || new (lib().Panel)();
  panel.expired(conf.zones, Date.now());
  const D = lib();
  laps = laps || new D.Laps();
  laps.expired(Date.now());
  const now = new Date();
  let st = D.state(conf.zones, now, panel.opened, laps);
  // zone a tempo che devono comparire adesso: con un contenuto obbligatorio in onda aspettano la sua fine
  const due = conf.zones.filter((z) => D.show(z).mode === 'timed' && st.zones[z.id]?.visible && !visibleSince[z.id]);
  let holding = false;
  if (due.length && holdSeq !== null && loopSeq !== holdSeq) {
    holdSeq = null;                                  // il contenuto atteso è finito: le zone compaiono
  } else if (due.length && (holdSeq !== null || mandatoryOn)) {
    holdSeq = holdSeq ?? loopSeq;
    holding = true;
    const held = new Set(due.map((z) => z.id));
    st = D.state(conf.zones.filter((z) => !held.has(z.id)), now, panel.opened, laps);   // la principale non fa posto
  } else if (!due.length) {
    holdSeq = null;
  }
  lastState = st;
  notePlays(st);
  noteCover(!!D.covered?.(conf.zones, st));
  apply(true);
  timer = window.setTimeout(tick, holding || Object.keys(panel.opened).length ? 1000 : lastState.next);
}

/** «×» sopra una zona aperta da un pulsante: la chiude subito (sotto la barra del player, che compare in alto al tocco,
 * e fuori dalle strisce delle gesture: bordi 2,5%, angoli 8% del lato corto). */
function closeButton(id: string): HTMLElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'onda-zone-close';
  b.textContent = '×';
  b.setAttribute('aria-label', 'Chiudi');
  b.style.cssText = 'position:absolute;top:max(72px,9.5vmin);right:3.5vmin;z-index:9999;width:7vmin;height:7vmin;min-width:44px;' +
    'min-height:44px;border:0;border-radius:50%;background:rgba(0,0,0,.6);color:#fff;font-size:4.5vmin;line-height:1;' +
    'cursor:pointer;box-shadow:0 2px 10px rgba(0,0,0,.4)';
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    if (conf && panel?.act(conf.zones, { onda: 'action', action: 'close', zone: id }, Date.now()).changed) {
      tick();
    }
  });
  return b;
}

/** App chiesta da un pulsante «Mostra un'app» sopra il contenuto della regione (url vuoto: la toglie). */
function showApp(el: HTMLElement, url: string) {
  let f = el.querySelector<HTMLIFrameElement>(':scope > iframe.onda-zone-show');
  if (!url) {
    f?.remove();
    return;
  }
  if (!f) {
    f = document.createElement('iframe');
    f.className = 'onda-zone-show';
    f.setAttribute('tabindex', '-1');
    f.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;border:0;z-index:5;pointer-events:auto;background:#000';
    const close = el.querySelector(':scope > .onda-zone-close');
    el.insertBefore(f, close);
  }
  if (f.getAttribute('src') !== url) {
    f.setAttribute('src', url);
  }
}

/** Azione di un pulsante o di una gesta. */
function act(d: any) {
  if (!conf) {
    return;
  }
  panel = panel || new (lib().Panel)();
  const res = panel.act(conf.zones, d, Date.now());
  if (res.missing) {
    console.warn(`[ONDA] Pulsantiera: zona «${res.missing}» non trovata (o non «aperta da un pulsante»)`);
  }
  if (res.event) {
    (window as any).ondaAPI?.touchEvent?.(res.event);       // evento touch.zone per le regole, come le zone tocco
  }
  if (res.player) {
    console.log(`[ONDA] Azione del player dallo schermo: ${res.player}`);
    void playerAction?.(res.player);
  }
  if (res.changed || res.swap) {
    tick();
  }
}

// azioni del player (Onda 0.129.0): le fa il renderer, con il PIN come la barra (renderer.ts → setPlayerAction)
let playerAction: ((name: string) => Promise<void> | void) | null = null;
export function setPlayerAction(fn: (name: string) => Promise<void> | void) {
  playerAction = fn;
}

// gesture al centro (Onda 0.129.0): tocchi che arrivano al documento nella parte centrale (le regioni non toccabili
// lasciano passare i tocchi; Pulsantiera e zone aperte se li tengono); non si fermano
let centerG: { g: any; fire: (key: string | null) => void } | null = null;
function onCenter(kind: 'down' | 'move' | 'up', e: PointerEvent) {
  if (!centerG) {
    return;
  }
  const { g, fire } = centerG;
  if (kind === 'down') {
    const t = e.target as HTMLElement | null;
    if (lib().center(e.clientX, e.clientY, window.innerWidth, window.innerHeight) &&
        !t?.closest?.('.onda-gestures, .onda-zone-close, button, a, input, .onda-pin')) {
      g.down('center', e.clientX, e.clientY, Date.now());
    }
  } else if (g.cur && g.cur.area === 'center') {
    fire(kind === 'move' ? g.move(e.clientX, e.clientY, Date.now()) : g.up(e.clientX, e.clientY, Date.now()));
  }
}

let gestureBox: HTMLElement | null = null;
let gestureTimer: number | undefined;

/** Strisce delle gesture (solo dove la composizione ne ha una), sopra il layout e le sue pagine. */
function placeGestures() {
  gestureBox?.remove();
  gestureBox = null;
  centerG = null;
  const list = conf?.gestures || [];
  if (!list.length) {
    return;
  }
  const D = lib();
  const W = window.innerWidth;
  const H = window.innerHeight;
  const keys = list.map((g) => g.gesture);
  const g = new D.Gestures(keys, W, H);
  const fire = (key: string | null) => {
    if (!key) {
      return;
    }
    console.log(`[ONDA] Gesta ${key}`);
    const msg = D.gestureAction(conf?.gestures || [], key);
    if (msg) {
      act(msg);
    }
  };
  const box = document.createElement('div');
  box.className = 'onda-gestures';
  box.style.cssText = 'position:fixed;top:0;left:0;width:0;height:0;z-index:2147483000';
  for (const s of D.strips(keys, W, H)) {
    const el = document.createElement('div');
    el.dataset.area = s.area;
    el.style.cssText = `position:fixed;left:${s.left}px;top:${s.top}px;width:${s.width}px;height:${s.height}px;` +
      'background:transparent;touch-action:none;user-select:none';
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        // già rilasciato
      }
      g.down(s.area, e.clientX, e.clientY, Date.now());
      window.clearTimeout(gestureTimer);
      gestureTimer = window.setTimeout(() => fire(g.hold(Date.now())), D.HOLD_MS);
    });
    el.addEventListener('pointermove', (e) => fire(g.move(e.clientX, e.clientY, Date.now())));
    el.addEventListener('pointerup', (e) => {
      window.clearTimeout(gestureTimer);
      fire(g.up(e.clientX, e.clientY, Date.now()));
    });
    el.addEventListener('pointercancel', () => {
      window.clearTimeout(gestureTimer);
      g.cur = null;
    });
    box.appendChild(el);
  }
  document.body.appendChild(box);
  gestureBox = box;
  if (keys.some((k) => k.includes('_center'))) {
    centerG = { g, fire };
  }
}

/** Il contenuto di una zona è finito (Onda 0.129.0): la chiude se è a tempo con end "content" e si vede adesso. */
function contentEnded(zoneId: string | undefined) {
  if (!conf || !zoneId || !visibleSince[zoneId]) {
    return;
  }
  laps = laps || new (lib().Laps)();
  if (laps.ended(conf.zones, zoneId, Date.now())) {
    tick();
  }
}

function onVideoEnded(e: Event) {
  const t = e.target as HTMLElement | null;
  if (t && t.tagName === 'VIDEO') {
    contentEnded(t.closest<HTMLElement>('[data-onda-zone]')?.dataset.ondaZone);
  }
}

/** Messaggi delle pagine della Pulsantiera (e fine delle app): solo da Onda (origine nella configurazione). */
function onMessage(e: MessageEvent) {
  const d: any = e.data;
  if (!conf || !conf.origin || e.origin !== conf.origin || !d || typeof d !== 'object') {
    return;
  }
  if (d.onda === 'ended') {                 // app di Onda in una regione: testo scorrevole o social a fine giro
    for (const [z, el] of regions()) {
      if ([...el.querySelectorAll('iframe')].some((f) => f.contentWindow === e.source)) {
        contentEnded(z.id);
      }
    }
    return;
  }
  panel = panel || new (lib().Panel)();
  if (d.onda === 'activity') {
    panel.touch(Date.now());
    return;
  }
  if (d.onda !== 'action') {
    return;
  }
  if (d.action === 'show') {
    // solo pagine delle app di Onda, aperte dalla stessa origine della Pulsantiera
    const path = typeof d.url === 'string' ? d.url : '';
    act({ onda: 'action', action: 'show', zone: d.zone,
      url: /^\/apps\/[0-9a-f-]{36}\/show\?/.test(path) ? conf.origin + path : '' });
    return;
  }
  act(d);
}

async function loadConf() {
  try {
    const c = await (window as any).ondaAPI?.composition();
    const next: Conf = c && Array.isArray(c.zones) && c.zones.length ? c : null;
    if (JSON.stringify(next) !== JSON.stringify(conf)) {
      conf = next;
      // zone sparite dalla configurazione: la loro comparsa in corso non conta più (niente secondi gonfiati)
      Object.keys(visibleSince).filter((id) => !conf?.zones.some((z) => z.id === id)).forEach((id) => delete visibleSince[id]);
      console.log(`[ONDA] Composizione: ${conf ? `${conf.zones.length} zone, ${conf.gestures?.length || 0} gesture` :
        'nessuna zona a comparsa'}`);
      placeGestures();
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
  window.addEventListener('message', onMessage);
  document.addEventListener('ended', onVideoEnded, true);   // «ended» non risale: si prende in cattura
  document.addEventListener('pointerdown', (e) => onCenter('down', e), true);
  document.addEventListener('pointermove', (e) => onCenter('move', e), true);
  document.addEventListener('pointerup', (e) => onCenter('up', e), true);
  window.addEventListener('resize', () => placeGestures());
  document.addEventListener('pointerdown', () => panel?.touch(Date.now()), true);
  window.addEventListener('blur', () => panel?.touch(Date.now()));      // tocco dentro una pagina della zona
  // nuove regioni (layout ricaricato, nuovo giro): stato subito, senza animazione
  new MutationObserver((muts) => {
    if (conf && muts.some((m) => m.addedNodes.length)) {
      apply(false);
    }
  }).observe(document.body, { childList: true, subtree: true });
}
