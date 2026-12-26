/*
 * Onda – regista delle composizioni (fase B di «Composizioni, zone e interattività», 0.102.0).
 *
 * Decide in ogni momento quali zone di una composizione sono visibili e dove sta la zona principale. Unico codice per
 * Onda Player Web (play.js), per l'anteprima di Onda Console e per Onda Player, che ne tiene una copia IDENTICA in
 * src/main/onda/onda-director.js (come onda-touch.js): quando cambia qui va ricopiato là. Prove:
 * tests/js/onda-director.test.cjs. compositions.py controlla le stesse regole in Python.
 *
 * Una zona (frazioni dello schermo in rect: left, top, width, height) ha "show":
 *   {mode: "always"}                               sempre visibile (fase A);
 *   {mode: "timed", every: min, for: s, offset: min, from: "HH:MM", to: "HH:MM", push: "overlay"|"shrink",
 *    effect: "slide"|"fade"|"zoom"|"none"}
 *     compare ogni `every` minuti per `for` secondi, a partire da `offset` minuti dopo la mezzanotte (ora del
 *     dispositivo: tutti gli schermi della sede insieme, anche senza rete), facoltativamente solo tra from e to.
 *     push "shrink": la principale si rimpicciolisce (in proporzione, senza deformare) e fa posto; "overlay": la
 *     zona le si sovrappone. Lo shrink vale solo per una zona che occupa un lato intero della principale; show.space
 *     (facoltativo) è lo spazio da liberare al posto del rettangolo della zona (celle di una griglia, 0.104.0).
 *
 *     Con laps: N (0.129.0) compare invece alla fine di ogni N-esimo giro del loop (Laps.lap, chiamata da chi suona
 *     il loop quando ricomincia dal primo contenuto) e resta per `for` secondi; every, offset e fascia non contano.
 *     Con end: "content" (0.129.0) si chiude quando il suo contenuto finisce (video finito, giro del testo scorrevole:
 *     Laps.ended), con `for` come durata massima.
 *
 *   {mode: "manual", idle: s, push, effect}   (fase C, 0.105.0) aperta e chiusa dai pulsanti di una Pulsantiera
 *     (app "buttons", messaggi postMessage {onda: "action", action, zone, event}); si richiude da sola dopo `idle`
 *     secondi senza tocchi (di serie 300) con l'animazione al contrario.
 *
 * state(zones, date, opened, laps) → {main: rect, zones: {id: {visible, rect}}, next: ms al prossimo cambiamento}.
 *   opened: {id: true} zone "manual" aperte adesso; laps: Laps() (facoltativo) con i giri del loop e le chiusure
 *   alla fine del contenuto.
 * Laps(): lap(zones, now) a ogni nuovo giro del loop (ritorna se ha aperto zone), ended(zones, id, now) quando il
 *   contenuto di una zona finisce (ritorna se l'ha chiusa), expired(now), visible(z, now, timedOn).
 * Panel(): zone aperte dai pulsanti, con l'inattività: act(zones, msg, now) applica un'azione e ritorna
 *   {changed, event} (event: nome da mandare alle regole come touch.zone), touch(now) segna un tocco,
 *   shown: {id: url} app mostrate al posto del contenuto della zona (azione "show", 0.127.0: {onda: "action",
 *   action: "show", zone, url}; act ritorna anche url e swap = true se la zona era già aperta con un'altra app; chi
 *   chiama controlla che l'indirizzo sia una pagina /apps/ di Onda prima di aprirlo),
 *   expired(zones, now) chiude quelle ferme da troppo e ritorna se ne ha chiuse.
 * transform(mainRect, newRect) → {scale, x, y}: trasformazione CSS (frazioni dello schermo) che porta il contenuto
 * della principale nel nuovo rettangolo, senza ridimensionare davvero il video (fluida anche su CPU deboli).
 * hidden(zone) → stile da applicare quando la zona è nascosta (spostamento verso il bordo più vicino, dissolvenza,
 * zoom): il chiamante lo mette in transform/opacity con una transition di DURATION_MS.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) { module.exports = factory(); } else { root.OndaDirector = factory(); }
}(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var DURATION_MS = 700;
  var EFFECTS = ["slide", "fade", "zoom", "none"];
  var EPS = 0.0005;

  function minutes(hhmm) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ""));
    return m ? Math.min(1440, Number(m[1]) * 60 + Number(m[2])) : null;
  }

  function show(z) {
    var s = (z && z.show) || {};
    if (s.mode === "manual") {
      return { mode: "manual", idle: Math.max(15, Math.min(3600, Number(s.idle) || 300)),
               push: s.push === "shrink" ? "shrink" : "overlay",
               effect: EFFECTS.indexOf(s.effect) >= 0 ? s.effect : "slide" };
    }
    if (s.mode !== "timed") { return { mode: "always" }; }
    var every = Math.max(1, Math.min(1440, Number(s.every) || 30));
    var laps = Math.max(0, Math.min(100, Math.floor(Number(s.laps) || 0)));
    var dur = Math.max(5, Math.min(laps ? 3600 : every * 60, Number(s["for"]) || 60));
    return { mode: "timed", every: every, "for": dur, offset: Math.max(0, Number(s.offset) || 0) % every,
             from: minutes(s.from), to: minutes(s.to), push: s.push === "shrink" ? "shrink" : "overlay",
             effect: EFFECTS.indexOf(s.effect) >= 0 ? s.effect : "slide", laps: laps,
             end: s.end === "content" ? "content" : "time" };
  }

  /** Secondi dalla mezzanotte locale del dispositivo. */
  function daySeconds(date) {
    return date.getHours() * 3600 + date.getMinutes() * 60 + date.getSeconds() + date.getMilliseconds() / 1000;
  }

  function inWindow(s, sec) {
    if (s.from === null || s.to === null || s.from === s.to) { return true; }
    var m = sec / 60;
    return s.from < s.to ? (m >= s.from && m < s.to) : (m >= s.from || m < s.to);
  }

  /** Visibile adesso? E tra quanti ms cambia (al massimo 60 s: si ricontrolla comunque ogni minuto). */
  function timing(z, date) {
    var s = show(z);
    if (s.mode !== "timed") { return { visible: true, next: 60000 }; }
    if (s.laps) { return { visible: false, next: 60000 }; }      // a giri: la apre Laps
    var sec = daySeconds(date);
    var period = s.every * 60;
    var phase = ((sec - s.offset * 60) % period + period) % period;
    var on = phase < s["for"] && inWindow(s, sec);
    var left = on ? s["for"] - phase : period - phase;
    return { visible: on, next: Math.max(200, Math.min(60000, Math.round(left * 1000))) };
  }

  function right(r) { return r.left + r.width; }
  function bottom(r) { return r.top + r.height; }

  /** Lato della principale che la zona occupa per intero ("top", "bottom", "left", "right") o "". */
  function side(main, r) {
    var fullW = r.left <= main.left + EPS && right(r) >= right(main) - EPS;
    var fullH = r.top <= main.top + EPS && bottom(r) >= bottom(main) - EPS;
    if (fullW && r.top <= main.top + EPS && bottom(r) < bottom(main)) { return "top"; }
    if (fullW && bottom(r) >= bottom(main) - EPS && r.top > main.top) { return "bottom"; }
    if (fullH && r.left <= main.left + EPS && right(r) < right(main)) { return "left"; }
    if (fullH && right(r) >= right(main) - EPS && r.left > main.left) { return "right"; }
    return "";
  }

  /** Rettangolo della principale dopo aver fatto posto alla zona (o com'era, se la zona non occupa un lato). */
  function shrinkRect(main, r) {
    var out = { left: main.left, top: main.top, width: main.width, height: main.height };
    switch (side(main, r)) {
      case "top": out.top = bottom(r); out.height = bottom(main) - out.top; break;
      case "bottom": out.height = r.top - main.top; break;
      case "left": out.left = right(r); out.width = right(main) - out.left; break;
      case "right": out.width = r.left - main.left; break;
      default: break;
    }
    return out;
  }

  // ---------------------------------------------------------------- giri del loop e fine del contenuto (0.129.0)
  function Laps() {
    this.count = 0;
    this.open = {};          // zone a giri aperte: id → fino a quando (ms)
    this.closed = {};        // zone a tempo chiuse prima perché il contenuto è finito: id → fino a quando (ms)
  }
  Laps.prototype.lap = function (zones, now) {
    this.count += 1;
    var self = this, any = false;
    (zones || []).forEach(function (z) {
      var s = show(z);
      if (s.mode === "timed" && s.laps && self.count % s.laps === 0) {
        self.open[z.id] = now + s["for"] * 1000;
        delete self.closed[z.id];
        any = true;
      }
    });
    return any;
  };
  Laps.prototype.ended = function (zones, id, now) {
    var z = null;
    for (var i = 0; i < (zones || []).length; i++) { if (zones[i].id === id) { z = zones[i]; } }
    var s = z ? show(z) : null;
    if (!s || s.mode !== "timed" || s.end !== "content") { return false; }
    if (s.laps) {
      if (!this.open[id]) { return false; }
      delete this.open[id];
      return true;
    }
    if (this.closed[id] && this.closed[id] > now) { return false; }
    this.closed[id] = now + s["for"] * 1000;      // copre il resto della comparsa (non dura più di `for`)
    return true;
  };
  Laps.prototype.expired = function (now) {
    var self = this, any = false;
    [this.open, this.closed].forEach(function (m) {
      Object.keys(m).forEach(function (id) { if (m[id] <= now) { delete m[id]; any = any || m === self.open; } });
    });
    return any;
  };
  Laps.prototype.visible = function (z, now, timedOn) {
    var s = show(z);
    if (s.laps) { return !!(this.open[z.id] && this.open[z.id] > now); }
    return timedOn && !(this.closed[z.id] && this.closed[z.id] > now);
  };
  Laps.prototype.next = function (now) {
    var next = 60000, self = this;
    [this.open, this.closed].forEach(function (m) {
      Object.keys(m).forEach(function (id) { next = Math.min(next, Math.max(200, m[id] - now)); });
    });
    return next;
  };

  function state(zones, date, opened, laps) {
    date = date || new Date();
    opened = opened || {};
    var main = null, out = {}, next = 60000;
    (zones || []).forEach(function (z) { if (z.kind === "main") { main = z.rect; } });
    main = main || { left: 0, top: 0, width: 1, height: 1 };
    var cur = { left: main.left, top: main.top, width: main.width, height: main.height };
    (zones || []).forEach(function (z) {
      if (z.kind === "main") { return; }
      var t = show(z).mode === "manual" ? { visible: !!opened[z.id], next: 60000 } : timing(z, date);
      if (laps && show(z).mode === "timed") {
        t = { visible: laps.visible(z, date.getTime(), t.visible), next: Math.min(t.next, laps.next(date.getTime())) };
      }
      next = Math.min(next, t.next);
      out[z.id] = { visible: t.visible, rect: z.rect };
      // show.space: spazio da liberare (contenuti a tempo in griglia: tutte le celle fanno posto alla fascia intera)
      if (t.visible && show(z).push === "shrink") { cur = shrinkRect(cur, (z.show && z.show.space) || z.rect); }
    });
    return { main: cur, zones: out, next: next };
  }

  /**
   * 0.131.0 (contenuti «coperti» nei report, decisione dell'utente del 26 dicembre 2026): una zona aperta da un
   * pulsante o da una gesta (mode "manual"), che si sovrappone (push "overlay") e copre almeno metà della principale.
   * Le zone a tempo non contano: sono programmate, non interattive. st = state(...).
   */
  var COVER_SHARE = 0.5;
  function covered(zones, st) {
    if (!st || !st.main) { return false; }
    var m = st.main, area = m.width * m.height;
    if (area <= 0) { return false; }
    return (zones || []).some(function (z) {
      if (z.kind === "main" || show(z).mode !== "manual" || show(z).push !== "overlay") { return false; }
      var v = st.zones && st.zones[z.id];
      if (!v || !v.visible) { return false; }
      var r = z.rect, w = Math.min(right(r), right(m)) - Math.max(r.left, m.left);
      var h = Math.min(bottom(r), bottom(m)) - Math.max(r.top, m.top);
      return w > 0 && h > 0 && (w * h) / area >= COVER_SHARE - 1e-9;
    });
  }

  /** Scala uniforme (il contenuto non si deforma) e spostamento, in frazioni dello schermo, da from a to. */
  function transform(from, to) {
    var k = Math.min(to.width / from.width, to.height / from.height, 1);
    var x = to.left + (to.width - from.width * k) / 2 - from.left;
    var y = to.top + (to.height - from.height * k) / 2 - from.top;
    return { scale: Math.round(k * 10000) / 10000, x: Math.round(x * 10000) / 10000, y: Math.round(y * 10000) / 10000 };
  }

  /** CSS di una zona nascosta: verso il bordo dello schermo più vicino (slide), trasparente (fade), piccola (zoom). */
  function hidden(z) {
    var s = show(z), r = (z.show && z.show.space) || z.rect;      // celle di una griglia: tutte dallo stesso lato
    if (s.effect === "fade" || s.effect === "none") { return { transform: "none", opacity: 0 }; }
    if (s.effect === "zoom") { return { transform: "scale(0.6)", opacity: 0 }; }
    var d = [["left", r.left], ["right", 1 - right(r)], ["top", r.top], ["bottom", 1 - bottom(r)]];
    d.sort(function (a, b) { return a[1] - b[1]; });
    var dir = side({ left: 0, top: 0, width: 1, height: 1 }, r) || d[0][0];     // fascia o colonna: dal suo lato
    var tx = dir === "left" ? "translateX(-105%)" : dir === "right" ? "translateX(105%)"
      : dir === "top" ? "translateY(-105%)" : "translateY(105%)";
    return { transform: tx, opacity: 1 };
  }

  var ACTIONS = ["open", "close", "toggle", "home", "event", "show", "player"];
  // azioni del player (0.129.0): le fa chi suona (Onda Player chiede il PIN dove serve), qui solo il nome
  var PLAYER_ACTIONS = ["identify", "settings", "config", "restart", "quit"];

  /** Zona per nome (come la scrive chi configura la Pulsantiera), senza badare a maiuscole e spazi. */
  function byName(zones, name) {
    var k = String(name || "").trim().toLowerCase();
    for (var i = 0; i < (zones || []).length; i++) {
      var z = zones[i];
      if (k && (String(z.name || "").trim().toLowerCase() === k || z.id === name)) { return z; }
    }
    return null;
  }

  function Panel() {
    this.opened = {};
    this.shown = {};
    this.last = 0;
  }
  Panel.prototype.touch = function (now) { this.last = now; };
  Panel.prototype.act = function (zones, msg, now) {
    var a = msg && msg.onda === "action" && ACTIONS.indexOf(msg.action) >= 0 ? msg.action : null;
    if (!a) { return { changed: false }; }
    this.last = now;
    if (a === "event") {
      var ev = String(msg.event || msg.zone || "").trim().slice(0, 80);
      return { changed: false, event: ev || null };
    }
    if (a === "player") {
      var pa = String(msg.zone || msg.target || "");
      return { changed: false, player: PLAYER_ACTIONS.indexOf(pa) >= 0 ? pa : null };
    }
    if (a === "home") {
      var any = Object.keys(this.opened).length > 0;
      this.opened = {};
      this.shown = {};
      return { changed: any };
    }
    var z = byName(zones, msg.zone);
    if (!z || show(z).mode !== "manual") { return { changed: false, missing: String(msg.zone || "") }; }
    var was = !!this.opened[z.id];
    if (a === "show") {
      var url = typeof msg.url === "string" ? msg.url.slice(0, 1000) : "";
      if (!url) { return { changed: false, missing: String(msg.zone || "") }; }
      var swap = was && this.shown[z.id] !== url;
      this.shown[z.id] = url;
      if (was) { return { changed: false, zone: z.id, open: true, url: url, swap: swap }; }
      a = "open";
    } else if (a !== "close" && !(a === "toggle" && was)) {
      if (was && this.shown[z.id]) {                // già aperta con un'app: torna il suo contenuto
        delete this.shown[z.id];
        return { changed: false, zone: z.id, open: true, url: "", swap: true };
      }
      delete this.shown[z.id];                      // aperta dal pulsante normale: il suo contenuto
    }
    var on = a === "open" ? true : a === "close" ? false : !was;
    if (on) {
      // una zona aperta chiude le altre che occupano lo stesso posto (stessa zona di destinazione dei pulsanti)
      var self = this;
      (zones || []).forEach(function (o) {
        if (o.id !== z.id && self.opened[o.id] && overlap(o.rect, z.rect)) { delete self.opened[o.id]; delete self.shown[o.id]; }
      });
      this.opened[z.id] = true;
    } else {
      delete this.opened[z.id];
      delete this.shown[z.id];
    }
    return { changed: on !== was, zone: z.id, open: on, url: on ? (this.shown[z.id] || "") : "" };
  };
  Panel.prototype.expired = function (zones, now) {
    var ids = Object.keys(this.opened);
    if (!ids.length) { return false; }
    var idle = 3600;
    ids.forEach(function (id) {
      var z = null;
      for (var i = 0; i < zones.length; i++) { if (zones[i].id === id) { z = zones[i]; } }
      if (z) { idle = Math.min(idle, show(z).idle); }
    });
    if (now - this.last < idle * 1000) { return false; }
    this.opened = {};
    this.shown = {};
    return true;
  };

  function overlap(a, b) {
    return a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;
  }

  // ---------------------------------------------------------------- gesture (fase C, 0.106.0)
  // Catalogo fisso: scorrimento da un bordo verso il centro (swipe_top|bottom|left|right), da un angolo verso il
  // centro (swipe_tl|tr|bl|br), tocco lungo (hold_*) e doppio tocco (double_*) in un angolo. Le prendono strisce
  // trasparenti sopra tutto (lungo i bordi e quadrati negli angoli, solo dove serve: strips()), così funzionano sopra
  // video, app e pagine web. Gestures(list, w, h): down(area, x, y, t), move(x, y, t), up(x, y, t), hold(t) ritornano
  // il nome della gesta riconosciuta (una sola per tocco) o null; il chiamante richiama hold() dopo HOLD_MS.
  var EDGES = ["top", "bottom", "left", "right"], CORNERS = ["tl", "tr", "bl", "br"];
  var INWARD = { top: [0, 1], bottom: [0, -1], left: [1, 0], right: [-1, 0],
                 tl: [1, 1], tr: [-1, 1], bl: [1, -1], br: [-1, -1] };
  var GESTURES = [];
  EDGES.concat(CORNERS).forEach(function (a) { GESTURES.push("swipe_" + a); });
  CORNERS.forEach(function (a) { GESTURES.push("hold_" + a); GESTURES.push("double_" + a); });
  // al centro (0.129.0): doppio tocco e scorrimenti in una direzione. Niente strisce: chi suona passa a down("center")
  // i tocchi che arrivano alla pagina dentro center() e non su una zona da toccare (i contenuti restano toccabili)
  var CENTER_DIRS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
  GESTURES.push("double_center");
  Object.keys(CENTER_DIRS).forEach(function (d) { GESTURES.push("swipe_center_" + d); });

  /** Il punto (pixel) è nella parte centrale dello schermo (lontano dai bordi delle altre gesture)? */
  function center(x, y, w, h) {
    return x >= w * 0.12 && x <= w * 0.88 && y >= h * 0.12 && y <= h * 0.88;
  }
  var HOLD_MS = 1500, TAP_MS = 350, DOUBLE_MS = 450, SWIPE_MS = 1200;

  function sizes(w, h) {
    var m = Math.min(w, h);
    return { edge: Math.max(18, Math.round(m * 0.025)), corner: Math.max(48, Math.round(m * 0.08)),
             dist: Math.max(60, Math.round(m * 0.12)), tol: Math.max(16, Math.round(m * 0.03)) };
  }

  /** Strisce da mettere sopra tutto, in pixel: bordi per gli scorrimenti, angoli (sopra i bordi) per le altre. */
  function strips(list, w, h) {
    var s = sizes(w, h), out = [];
    var has = function (k) { return (list || []).indexOf(k) >= 0; };
    EDGES.forEach(function (a) {
      if (!has("swipe_" + a)) { return; }
      out.push({ area: a, left: a === "right" ? w - s.edge : 0, top: a === "bottom" ? h - s.edge : 0,
                 width: a === "top" || a === "bottom" ? w : s.edge, height: a === "left" || a === "right" ? h : s.edge });
    });
    CORNERS.forEach(function (a) {
      if (!has("swipe_" + a) && !has("hold_" + a) && !has("double_" + a)) { return; }
      out.push({ area: a, left: a[1] === "r" ? w - s.corner : 0, top: a[0] === "b" ? h - s.corner : 0,
                 width: s.corner, height: s.corner });
    });
    return out;
  }

  function Gestures(list, w, h) {
    this.list = (list || []).filter(function (k) { return GESTURES.indexOf(k) >= 0; });
    this.s = sizes(w, h);
    this.cur = null;
    this.tap = null;
  }
  Gestures.prototype.has = function (k) { return this.list.indexOf(k) >= 0; };
  Gestures.prototype.down = function (area, x, y, t) {
    this.cur = INWARD[area] || area === "center" ? { area: area, x: x, y: y, t: t, moved: false, done: false } : null;
    return null;
  };
  Gestures.prototype.move = function (x, y, t) {
    var c = this.cur;
    if (!c || c.done) { return null; }
    var dx = x - c.x, dy = y - c.y;
    if (Math.abs(dx) > this.s.tol || Math.abs(dy) > this.s.tol) { c.moved = true; }
    if (t - c.t > SWIPE_MS) { return null; }
    var d = this.s.dist, self = this;
    var straight = function (edge) {           // scorrimento verso il centro, perpendicolare al bordo
      var v = INWARD[edge], along = dx * v[0] + dy * v[1], across = Math.abs(dx * v[1] + dy * v[0]);
      return self.has("swipe_" + edge) && along >= d && across <= along * 0.7;
    };
    var hit = null;
    if (c.area === "center") {                 // un po' più lungo che dai bordi: al centro si tocca anche per altro
      Object.keys(CENTER_DIRS).forEach(function (k) {
        var v = CENTER_DIRS[k], along = dx * v[0] + dy * v[1], across = Math.abs(dx * v[1] + dy * v[0]);
        if (!hit && self.has("swipe_center_" + k) && along >= d * 1.5 && across <= along * 0.6) { hit = "swipe_center_" + k; }
      });
    } else if (CORNERS.indexOf(c.area) >= 0) {
      var v = INWARD[c.area], inX = dx * v[0], inY = dy * v[1];
      if (this.has("swipe_" + c.area) && inX >= d * 0.6 && inY >= d * 0.6 &&
          Math.min(inX, inY) >= Math.max(inX, inY) * 0.4) {
        hit = "swipe_" + c.area;
      } else if (straight(c.area[0] === "t" ? "top" : "bottom")) {
        hit = "swipe_" + (c.area[0] === "t" ? "top" : "bottom");
      } else if (straight(c.area[1] === "l" ? "left" : "right")) {
        hit = "swipe_" + (c.area[1] === "l" ? "left" : "right");
      }
    } else if (straight(c.area)) {
      hit = "swipe_" + c.area;
    }
    if (hit) { c.done = true; this.tap = null; }
    return hit;
  };
  Gestures.prototype.hold = function (t) {
    var c = this.cur;
    if (!c || c.done || c.moved || t - c.t < HOLD_MS - 50 || !this.has("hold_" + c.area)) { return null; }
    c.done = true;
    this.tap = null;
    return "hold_" + c.area;
  };
  Gestures.prototype.up = function (x, y, t) {
    var hit = this.move(x, y, t), c = this.cur;           // scorrimento finito proprio al rilascio
    this.cur = null;
    if (hit || !c || c.done) { return hit; }
    if (c.moved || t - c.t > TAP_MS) { this.tap = null; return null; }
    var near = !this.tap || c.area !== "center" ||                      // al centro: due tocchi nello stesso punto
      Math.abs(c.x - this.tap.x) + Math.abs(c.y - this.tap.y) <= this.s.dist;
    if (this.tap && this.tap.area === c.area && near && c.t - this.tap.t <= DOUBLE_MS && this.has("double_" + c.area)) {
      this.tap = null;
      return "double_" + c.area;
    }
    this.tap = { area: c.area, t: t, x: c.x, y: c.y };
    return null;
  };

  /** Azione della gesta (come un pulsante della Pulsantiera): messaggio per Panel.act, o null. */
  function gestureAction(conf, key) {
    for (var i = 0; i < (conf || []).length; i++) {
      var g = conf[i];
      if (g && g.gesture === key) {
        return { onda: "action", action: g.action, zone: g.target || "", event: g.action === "event" ? g.target : "" };
      }
    }
    return null;
  }

  return { state: state, covered: covered, COVER_SHARE: COVER_SHARE, Panel: Panel, Laps: Laps, PLAYER_ACTIONS: PLAYER_ACTIONS, center: center, byName: byName, ACTIONS: ACTIONS, timing: timing, show: show, side: side, shrinkRect: shrinkRect, transform: transform,
           hidden: hidden, DURATION_MS: DURATION_MS, EFFECTS: EFFECTS,
           GESTURES: GESTURES, HOLD_MS: HOLD_MS, strips: strips, Gestures: Gestures, gestureAction: gestureAction };
}));
