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
 * state(zones, date) → {main: rect, zones: {id: {visible, rect}}, next: ms al prossimo cambiamento}.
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
    if (s.mode !== "timed") { return { mode: "always" }; }
    var every = Math.max(1, Math.min(1440, Number(s.every) || 30));
    var dur = Math.max(5, Math.min(every * 60, Number(s["for"]) || 60));
    return { mode: "timed", every: every, "for": dur, offset: Math.max(0, Number(s.offset) || 0) % every,
             from: minutes(s.from), to: minutes(s.to), push: s.push === "shrink" ? "shrink" : "overlay",
             effect: EFFECTS.indexOf(s.effect) >= 0 ? s.effect : "slide" };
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

  function state(zones, date) {
    date = date || new Date();
    var main = null, out = {}, next = 60000;
    (zones || []).forEach(function (z) { if (z.kind === "main") { main = z.rect; } });
    main = main || { left: 0, top: 0, width: 1, height: 1 };
    var cur = { left: main.left, top: main.top, width: main.width, height: main.height };
    (zones || []).forEach(function (z) {
      if (z.kind === "main") { return; }
      var t = timing(z, date);
      next = Math.min(next, t.next);
      out[z.id] = { visible: t.visible, rect: z.rect };
      // show.space: spazio da liberare (contenuti a tempo in griglia: tutte le celle fanno posto alla fascia intera)
      if (t.visible && show(z).push === "shrink") { cur = shrinkRect(cur, (z.show && z.show.space) || z.rect); }
    });
    return { main: cur, zones: out, next: next };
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

  return { state: state, timing: timing, show: show, side: side, shrinkRect: shrinkRect, transform: transform,
           hidden: hidden, DURATION_MS: DURATION_MS, EFFECTS: EFFECTS };
}));
