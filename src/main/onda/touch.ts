/*
 * Onda Player - schermo touch: pagine web da navigare dallo schermo, poi ritorno ai contenuti (AGPLv3, come il
 * progetto originale).
 *
 * Configurazione dello schermo da Onda (scheda dello schermo › Schermo touch, arriva con il contatto in
 * provision.ts e resta in onda.json): pagine, domini ammessi, secondi senza tocchi, conto alla rovescia, invito.
 * Decisioni (domini ammessi, inattività, conto alla rovescia) in onda-touch.js, copia IDENTICA di
 * backend/app/static/js/onda-touch.js di Onda (lo stesso codice di Onda Player Web).
 *
 * Due viste sopra la finestra del player:
 * - "chrome" (pagina locale trasparente): in attesa copre tutto lo schermo con l'invito e prende il primo tocco
 *   (anche sopra i widget del motore, che altrimenti se lo terrebbero); durante la navigazione è solo la barra in
 *   basso (pagine, Indietro, Torna ai contenuti); col conto alla rovescia torna a tutto schermo sopra la pagina.
 * - "browse": la pagina, in una sessione separata in memoria (cookie, cache e dati cancellati a ogni fine), senza
 *   finestre nuove, download, permessi (fotocamera, posizione, notifiche) e navigazione fuori dai domini ammessi.
 * Zone tocco (onda.26): in attesa un tocco in una zona dello schermo non apre la navigazione ma diventa l'evento
 * "touch.zone" (data.zone = nome) della fonte di Onda che lo accetta, eseguito qui come quelli dello scanner. Con le
 * sole zone (nessuna pagina) la vista "chrome" prende comunque i tocchi; i bordi si vedono solo se richiesto.
 * Mentre si naviga il loop del motore continua sotto senza audio; un evento (scanner, reazione) chiude la
 * navigazione. Fuori orario non si apre. Quante navigazioni e quanto sono durate va a Onda nel contatto.
 */
import { randomBytes } from 'crypto';
import { BrowserWindow, WebContentsView, session } from 'electron';
import { currentLoopWidget, currentPackage, executeLocal } from './events';
import touchSource from './onda-touch.js?raw';
import { isOn, normalize as normalizeHours } from './hours';
import { readSettings } from './provision';

const BAR_H = 76;
const PARTITION = 'onda-touch';          // senza "persist:": solo in memoria

let Lib: any = null;
let win: BrowserWindow | null = null;
let chrome: WebContentsView | null = null;
let browse: WebContentsView | null = null;
let conf: any = null;
let confKey = '';
let sess: any = null;
let startedAt = 0;
let mode: 'off' | 'idle' | 'browsing' | 'countdown' = 'off';
let ticker: NodeJS.Timeout | null = null;
let keyForward: ((event: Electron.Event, input: Electron.Input) => void) | null = null;
const usage = { sessions: 0, seconds: 0 };

export function touchLib(): any {
  if (!Lib) {
    const m: any = { exports: {} };
    // eslint-disable-next-line no-new-func
    new Function('module', 'exports', touchSource)(m, m.exports);
    Lib = m.exports;
  }
  return Lib;
}

const CHROME_HTML = `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;height:100%;background:transparent;font-family:system-ui,'Segoe UI',sans-serif;overflow:hidden;user-select:none}
#invite{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:rgba(23,22,27,.8);color:#fff;font-size:22px;
 padding:12px 26px;border-radius:99px;border:1px solid rgba(200,161,90,.7);white-space:nowrap;animation:p 3s ease-in-out infinite}
@keyframes p{0%,100%{opacity:.75}50%{opacity:1}}
#bar{position:fixed;left:0;right:0;bottom:0;height:${BAR_H}px;box-sizing:border-box;display:flex;gap:10px;align-items:center;padding:10px 14px;background:#17161B}
#pages{display:flex;gap:8px;flex:1;overflow-x:auto}
button{font:inherit;font-size:19px;min-height:52px;padding:0 20px;border-radius:10px;border:0;background:#2b2a31;color:#fff;white-space:nowrap;cursor:pointer}
button.on{background:#C8A15A;color:#17161B}button:disabled{opacity:.35}#close{background:#fff;color:#17161B;font-weight:700}
#cd{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.6)}
#cd .box{display:flex;flex-direction:column;gap:18px;align-items:center;background:#17161B;color:#fff;padding:28px 36px;border-radius:16px;font-size:28px;text-align:center}
#stay{background:#C8A15A;color:#17161B;font-weight:700;min-height:56px}[hidden]{display:none!important}
#zones{position:fixed;inset:0;pointer-events:none}.tz{position:absolute;box-sizing:border-box;border:3px dashed rgba(200,161,90,.9);
 background:rgba(200,161,90,.12);color:#fff;font:600 2.2vmin system-ui,sans-serif;padding:.6vmin 1vmin;text-shadow:0 1px 3px #000}
.rip{position:fixed;width:12vmin;height:12vmin;margin:-6vmin 0 0 -6vmin;border-radius:50%;pointer-events:none;background:rgba(255,255,255,.35);
 animation:r .6s ease-out forwards}@keyframes r{from{transform:scale(.3);opacity:1}to{transform:scale(1.4);opacity:0}}
</style></head><body>
<div id="zones" hidden></div><div id="invite" hidden></div>
<div id="bar" hidden><div id="pages"></div><button id="back" disabled>‹ Indietro</button><button id="close">Torna ai contenuti</button></div>
<div id="cd" hidden><div class="box"><b id="cdt"></b><button id="stay">Continua a navigare</button></div></div>
<script>
var mode='off',zones=[],pages=0;function say(m){console.log('ONDA-TOUCH:'+m)}
window.render=function(st){mode=st.mode;zones=st.zones||[];pages=st.pages.length;var $=function(i){return document.getElementById(i)};
 var zk=JSON.stringify(st.show_zones&&st.mode==='idle'?zones:[]),zb=$('zones');zb.hidden=zk==='[]';
 if(zb.dataset.k!==zk){zb.dataset.k=zk;zb.innerHTML='';JSON.parse(zk).forEach(function(z){var d=document.createElement('div');d.className='tz';
  d.style.left=z.left*100+'%';d.style.top=z.top*100+'%';d.style.width=z.width*100+'%';d.style.height=z.height*100+'%';d.textContent=z.name;zb.appendChild(d)})}
 $('invite').hidden=!(st.mode==='idle'&&st.invite);$('invite').textContent=st.invite||'';
 $('bar').hidden=st.mode!=='browsing';$('cd').hidden=st.mode!=='countdown';$('cdt').textContent=st.text||'';
 $('back').disabled=!st.canBack;var p=$('pages');
 if(p.dataset.k!==JSON.stringify(st.pages)){p.dataset.k=JSON.stringify(st.pages);p.innerHTML='';
  (st.pages.length>1?st.pages:[]).forEach(function(l,i){var b=document.createElement('button');b.textContent=l;b.onclick=function(){say('page:'+i)};p.appendChild(b)})}
 [].forEach.call(p.children,function(b,i){b.classList.toggle('on',i===st.page)})};
function zoneAt(x,y){var out=[];for(var i=0;i<zones.length;i++){var z=zones[i];if(x>=z.left&&x<=z.left+z.width&&y>=z.top&&y<=z.top+z.height){out.push(i)}}return out}
function ripple(x,y){var r=document.createElement('div');r.className='rip';r.style.left=x+'px';r.style.top=y+'px';document.body.appendChild(r);setTimeout(function(){r.remove()},700)}
document.addEventListener('pointerdown',function(e){if(mode!=='idle'){say('activity');return}
 var i=zoneAt(e.clientX/innerWidth,e.clientY/innerHeight);if(i.length){ripple(e.clientX,e.clientY);say('zone:'+i.join(','))}else if(pages){say('open')}},true);
document.getElementById('back').onclick=function(){say('back')};document.getElementById('close').onclick=function(){say('close')};
document.getElementById('stay').onclick=function(){say('activity')};
</script></body></html>`;

let page = 0;
let drawn = '';          // misure dell'ultimo disegno

function bounds() {
  const b = win!.getContentBounds();
  return { width: b.width, height: b.height };
}

function render(text = '') {
  if (!chrome) {
    return;
  }
  const { width, height } = bounds();
  drawn = `${width}x${height}`;
  if (mode === 'off') {
    chrome.setVisible(false);
  } else {
    chrome.setVisible(true);
    chrome.setBounds(mode === 'browsing' ? { x: 0, y: height - BAR_H, width, height: BAR_H } : { x: 0, y: 0, width, height });
  }
  if (browse) {
    browse.setBounds({ x: 0, y: 0, width, height: Math.max(0, height - BAR_H) });
  }
  const st = { mode, invite: conf?.invite || '', text, page, pages: (conf?.pages || []).map((p: any) => p.label),
    zones: conf?.zones || [], show_zones: !!conf?.show_zones,
    canBack: !!browse && browse.webContents.navigationHistory.canGoBack() };
  void chrome.webContents.executeJavaScript(`window.render && window.render(${JSON.stringify(st)})`).catch(() => undefined);
}

/** La configurazione è cambiata (contatto con Onda) o all'avvio. */
export function applyTouchConfig() {
  const raw = readSettings().touch;
  const key = JSON.stringify(raw || null);
  if (key === confKey) {
    return;
  }
  confKey = key;
  conf = touchLib().normalize(raw);
  if (!conf && sess) {
    closeTouch();
  }
  console.log(`[ONDA] Schermo touch ${conf ? `attivo: ${conf.pages.map((p: any) => p.url).join(', ') || 'nessuna pagina'}`
    + `${conf.zones.length ? `, zone ${conf.zones.map((z: any) => z.name).join(', ')}` : ''}` : 'spento'}`);
  update();
}

function hoursOn(): boolean {
  return isOn(normalizeHours(readSettings().hours));
}

function update() {
  if (!sess) {
    mode = conf && hoursOn() ? 'idle' : 'off';
  }
  render();
}

function activity() {
  if (sess) {
    sess.activity(Date.now());
    if (mode === 'countdown') {
      mode = 'browsing';
      render();
    }
  }
}

function load(i: number) {
  const p = conf?.pages?.[i];
  if (!p || !browse || !touchLib().allowed(p.url, conf)) {
    return;
  }
  page = i;
  void browse.webContents.loadURL(p.url).catch(() => undefined);
  render();
}

function guardSession() {
  const ses = session.fromPartition(PARTITION);
  if ((ses as any).__ondaGuard) {
    return ses;
  }
  (ses as any).__ondaGuard = true;
  ses.on('will-download', (e) => e.preventDefault());
  ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);
  return ses;
}

function openTouch() {
  if (!win || !conf || !conf.pages.length || sess || !hoursOn()) {
    return;
  }
  sess = new (touchLib().Session)(conf, Date.now());
  startedAt = Date.now();
  mode = 'browsing';
  page = 0;
  guardSession();
  browse = new WebContentsView({ webPreferences: { partition: PARTITION, sandbox: true, contextIsolation: true,
    nodeIntegration: false, devTools: false, spellcheck: false } });
  browse.setBackgroundColor('#ffffff');
  const wc = browse.webContents;
  const ok = (url: string) => touchLib().allowed(url, conf);
  wc.setWindowOpenHandler(({ url }) => {
    if (ok(url)) {
      void wc.loadURL(url).catch(() => undefined);      // i link "in una nuova finestra" si aprono qui
    }
    return { action: 'deny' };
  });
  const block = (e: Electron.Event, url: string) => {
    if (!ok(url)) {
      console.log(`[ONDA] Schermo touch: bloccato ${url.slice(0, 120)}`);
      e.preventDefault();
    }
  };
  wc.on('will-navigate', (e) => block(e, e.url));
  wc.on('will-redirect', (e) => block(e, e.url));
  wc.on('did-navigate', () => { activity(); render(); });
  wc.on('did-navigate-in-page', () => { activity(); render(); });
  wc.on('input-event', (_e, input) => {
    if (['mouseDown', 'touchStart', 'mouseWheel', 'gestureScrollBegin', 'keyDown', 'rawKeyDown'].includes(input.type)) {
      activity();
    }
  });
  if (keyForward) {
    wc.on('before-input-event', keyForward);            // lo scanner funziona anche mentre si naviga
  }
  win.contentView.addChildView(browse);
  win.contentView.addChildView(chrome!);                // la barra sopra la pagina
  win.webContents.setAudioMuted(true);
  load(0);
  wc.focus();
  ticker = setInterval(tick, 1000);
  console.log('[ONDA] Schermo touch: navigazione aperta');
}

function tick() {
  if (!sess) {
    return;
  }
  if (!conf || !hoursOn()) {
    closeTouch();
    return;
  }
  const r = sess.tick(Date.now());
  if (r.phase === 'end') {
    closeTouch();
  } else if (r.phase === 'countdown') {
    mode = 'countdown';
    render(touchLib().countdownText(r.left));
  } else if (mode !== 'browsing') {
    mode = 'browsing';
    render();
  }
}

/** Fine della navigazione: via la pagina e i suoi dati, i contenuti tornano con l'audio. */
export function closeTouch() {
  if (!sess) {
    return;
  }
  sess.end();
  sess = null;
  if (ticker) {
    clearInterval(ticker);
    ticker = null;
  }
  usage.sessions += 1;
  usage.seconds += Math.round((Date.now() - startedAt) / 1000);
  if (browse) {
    win?.contentView.removeChildView(browse);
    browse.webContents.close();
    browse = null;
  }
  void session.fromPartition(PARTITION).clearStorageData().catch(() => undefined);
  void session.fromPartition(PARTITION).clearCache().catch(() => undefined);
  win?.webContents.setAudioMuted(false);
  win?.webContents.focus();
  console.log('[ONDA] Schermo touch: navigazione chiusa, tornano i contenuti');
  update();
}

/** Uso da riferire a Onda nel prossimo contatto (undefined se non c'è niente). */
export function touchReport(): any {
  return usage.sessions ? { sessions: usage.sessions, seconds: usage.seconds } : undefined;
}

export function touchSent(r: any) {
  if (r) {
    usage.sessions -= r.sessions;
    usage.seconds -= r.seconds;
  }
}

let lastZone = { name: '', at: 0 };
const zoneTaps: any[] = [];          // per le prove automatiche

/** Tocco in una zona: evento touch.zone della fonte che lo accetta, eseguito qui (come lo scanner). */
export function zoneTap(hit: number | string) {
  // le zone sotto il dito, dall'alto (sesta revisione): conta la prima attiva adesso; una zona legata a un altro
  // contenuto (Onda 0.131.0) lascia passare il tocco a quelle sotto
  const all = String(hit).split(',').map(Number).map((n) => conf?.zones?.[n]).filter(Boolean);
  if (!all.length || sess || !hoursOn()) {
    return;
  }
  const cur = { widget: currentLoopWidget() || null };
  const z = all.find((x: any) => touchLib().zoneActive(x, cur));
  if (!z) {
    zoneTaps.push({ zone: all[0].name, result: 'not_on_air' });
    return;
  }
  touchZoneEvent(z.name);
}

/** Pulsante di una Pulsantiera con l'azione «evento» (Onda 0.105.0): come un tocco nella zona con quel nome. */
export function buttonEvent(name: string) {
  if (!name || sess || !hoursOn()) {
    return;
  }
  touchZoneEvent(name);
}

function touchZoneEvent(name: string) {
  const z = { name };
  const now = Date.now();
  if (lastZone.name === z.name && now - lastZone.at < 800) {
    return;                            // doppio tocco: uno solo
  }
  lastZone = { name: z.name, at: now };
  const src = (currentPackage()?.sources || []).find((s: any) => !s.types?.length || s.types.includes('touch.zone'));
  if (!src) {
    console.warn(`[ONDA] Schermo touch: zona ${z.name}, nessuna fonte per touch.zone su questo schermo `
      + '(Onda › Eventi › Fonti › Schermo touch)');
    zoneTaps.push({ zone: z.name, result: 'no_source' });
    return;
  }
  const d = executeLocal(src.id, 'touch', { id: `touch-${now}-${randomBytes(3).toString('hex')}`, type: 'touch.zone',
    data: { zone: z.name } });
  zoneTaps.push({ zone: z.name, result: d.result });
  console.log(`[ONDA] Schermo touch: zona ${z.name} → ${d.result}${d.detail ? ` (${d.detail})` : ''}`);
}

export function touchState() {
  return { mode, active: !!sess, page, zoneTaps };
}

export function attachTouch(w: BrowserWindow, forwardKeys?: (event: Electron.Event, input: Electron.Input) => void) {
  win = w;
  keyForward = forwardKeys || null;
  chrome = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false,
    devTools: false } });
  chrome.setBackgroundColor('#00000000');
  chrome.setVisible(false);
  chrome.webContents.on('console-message', (e: any) => {
    const msg: string = e?.message ?? '';
    if (!msg.startsWith('ONDA-TOUCH:')) {
      return;
    }
    const cmd = msg.slice('ONDA-TOUCH:'.length);
    if (cmd === 'open') {
      openTouch();
    } else if (cmd === 'activity') {
      activity();
    } else if (cmd === 'close') {
      closeTouch();
    } else if (cmd === 'back') {
      activity();
      if (browse?.webContents.navigationHistory.canGoBack()) {
        browse.webContents.navigationHistory.goBack();
      }
    } else if (cmd.startsWith('zone:')) {
      zoneTap(cmd.slice(5));
    } else if (cmd.startsWith('page:')) {
      activity();
      load(Number(cmd.slice(5)));
    }
  });
  if (keyForward) {
    chrome.webContents.on('before-input-event', keyForward);
  }
  chrome.webContents.on('did-finish-load', () => render());
  void chrome.webContents.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(CHROME_HTML)}`);
  w.contentView.addChildView(chrome);
  let settle: NodeJS.Timeout | null = null;
  w.on('resize', () => {
    render();
    // su X11 l'avviso può arrivare prima delle misure nuove: si ricontrolla quando la finestra si è fermata
    if (settle) {
      clearTimeout(settle);
    }
    settle = setTimeout(() => render(), 400);
  });
  // L'area utile può cambiare senza 'resize': la barra del menu che appare toglie 27 pixel e la finestra resta uguale
  // (Electron su Linux, misurato il 30 dicembre 2026). Le viste resterebbero più alte della finestra.
  setInterval(() => {
    if (w.isDestroyed()) {
      return;
    }
    const { width, height } = bounds();
    if (`${width}x${height}` !== drawn) {
      render();
    }
  }, 1000);
  setInterval(() => { if (!sess) { update(); } }, 30 * 1000);     // orari di accensione
  applyTouchConfig();
}
