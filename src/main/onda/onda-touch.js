/*
 * Onda – schermi touch: navigazione di pagine web dallo schermo, poi ritorno ai contenuti.
 *
 * Unico codice per Onda Player Web (play.js) e Onda Player, che ne tiene una copia IDENTICA in
 * src/main/onda/onda-touch.js (come onda-scanner.js): quando cambia qui va ricopiato là. Prove:
 * tests/js/onda-touch.test.cjs. touch.py di Onda (Python) controlla la configurazione con le stesse regole.
 *
 * Configurazione dello schermo (da Onda): pagine (1-4, la prima si apre al tocco), domini in più dove si può
 * navigare, secondi senza tocchi prima dell'avviso, durata del conto alla rovescia, scritta d'invito.
 * Si naviga solo in https e solo nei domini delle pagine (con i loro sottodomini) o in quelli aggiunti.
 *
 * Zone tocco (0.53.0): fino a 6 rettangoli dello schermo (frazioni: left, top, width, height) con un nome. Un tocco
 * in una zona non apre la navigazione: diventa l'evento "touch.zone" con data.zone = nome, che le regole degli eventi
 * trasformano in una reazione (stesso percorso dello scanner). Le pagine diventano facoltative se ci sono zone.
 * zoneAt(cfg, x, y) con x e y in frazioni dello schermo; la prima zona dell'elenco che contiene il punto vince.
 *
 * Session: chi la usa segnala ogni tocco o pagina nuova con activity() e chiama tick() ogni secondo:
 *   browsing → (idle_s senza tocchi) → countdown (countdown_s, "I contenuti riprendono tra N s") → end.
 * Un tocco durante il conto alla rovescia lo annulla e si continua a navigare.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) { module.exports = factory(); } else { root.OndaTouch = factory(); }
}(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var DEFAULTS = { idle_s: 60, countdown_s: 10, invite: "Tocca lo schermo per esplorare" };
  var MAX_PAGES = 4, MAX_DOMAINS = 20, MAX_ZONES = 6;

  function host(url) {
    var m = /^https:\/\/([^/?#:@]+)(?::\d+)?(?:[/?#]|$)/i.exec(String(url || "").trim());
    return m ? m[1].toLowerCase().replace(/\.$/, "") : null;
  }

  /** "www.esempio.it" → "esempio.it"; tiene solo nomi di dominio validi. */
  function cleanDomain(d) {
    var s = String(d || "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/[/?#].*$/, "")
      .replace(/:\d+$/, "").replace(/^\*\./, "").replace(/^www\./, "").replace(/\.$/, "");
    return /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(s) ? s : null;
  }

  function int(v, def, min, max) {
    var n = parseInt(v, 10);
    if (isNaN(n)) { n = def; }
    return Math.max(min, Math.min(max, n));
  }

  function frac(v) {
    var n = Number(v);
    return isFinite(n) ? Math.max(0, Math.min(1, n)) : NaN;
  }

  /** Nome di una zona: testo semplice breve (diventa il dato "zone" dell'evento). */
  function zoneName(v) {
    var s = String(v == null ? "" : v).replace(/[^A-Za-z0-9À-ÿ _-]/g, "").replace(/\s+/g, " ").trim().slice(0, 40);
    return s || null;
  }

  function zones(list) {
    var out = [], seen = {};
    (list || []).forEach(function (z) {
      if (out.length >= MAX_ZONES || !z) { return; }
      var name = zoneName(z.name), l = frac(z.left), t = frac(z.top), w = frac(z.width), h = frac(z.height);
      if (!name || seen[name.toLowerCase()] || isNaN(l + t + w + h)) { return; }
      w = Math.min(w, 1 - l);
      h = Math.min(h, 1 - t);
      if (w < 0.02 || h < 0.02) { return; }
      seen[name.toLowerCase()] = true;
      var zone = { name: name, left: l, top: t, width: w, height: h };
      // Onda 0.131.0: zona legata a un contenuto (chiave del loop; widget del motore per Onda Player)
      if (z.content) {
        zone.content = String(z.content).slice(0, 80);
        zone.widgets = (Array.isArray(z.widgets) ? z.widgets : []).map(Number).filter(function (n) { return n > 0; }).slice(0, 50);
      }
      out.push(zone);
    });
    return out;
  }

  /** Zona toccata (x, y in frazioni dello schermo) o null. Con cur (contenuto in onda, vedi zoneActive) solo le zone
   *  attive adesso: una zona legata a un altro contenuto lascia passare il tocco a quelle sotto (sesta revisione). */
  function zoneAt(cfg, x, y, cur) {
    var zs = (cfg && cfg.zones) || [];
    for (var i = 0; i < zs.length; i++) {
      var z = zs[i];
      if (x >= z.left && x <= z.left + z.width && y >= z.top && y <= z.top + z.height &&
          (cur === undefined || zoneActive(z, cur))) { return z; }
    }
    return null;
  }

  /**
   * La zona risponde adesso? Sempre, se non è legata a un contenuto; altrimenti solo mentre quel contenuto è in onda
   * nella principale: cur = {key} (Onda Player Web) o {widget} (Onda Player). Fuori dal suo contenuto il tocco nella
   * zona non fa niente (Onda 0.131.0).
   */
  function zoneActive(z, cur) {
    if (!z || !z.content) { return !!z; }
    if (!cur) { return false; }
    return (cur.key != null && cur.key === z.content) || (cur.widget != null && (z.widgets || []).indexOf(Number(cur.widget)) >= 0);
  }

  /** Configurazione pulita, o null se la modalità touch è spenta o non ha né pagine né zone valide. */
  function normalize(cfg) {
    if (!cfg || cfg.enabled === false) { return null; }
    var pages = [];
    (cfg.pages || []).forEach(function (p) {
      if (pages.length < MAX_PAGES && p && host(p.url)) {
        pages.push({ label: String(p.label || host(p.url)).slice(0, 40), url: String(p.url).trim().slice(0, 500) });
      }
    });
    var zs = zones(cfg.zones);
    if (!pages.length && !zs.length) { return null; }
    var domains = [];
    pages.map(function (p) { return cleanDomain(host(p.url)); }).concat((cfg.domains || []).map(cleanDomain))
      .forEach(function (d) { if (d && domains.indexOf(d) < 0 && domains.length < MAX_DOMAINS + MAX_PAGES) { domains.push(d); } });
    return {
      pages: pages, domains: domains, zones: zs, show_zones: !!cfg.show_zones,
      idle_s: int(cfg.idle_s, DEFAULTS.idle_s, 15, 1800),
      countdown_s: int(cfg.countdown_s, DEFAULTS.countdown_s, 3, 60),
      invite: cfg.invite == null ? DEFAULTS.invite : String(cfg.invite).slice(0, 80)
    };
  }

  /** Si può aprire questo indirizzo? Solo https, nei domini ammessi o nei loro sottodomini. */
  function allowed(url, cfg) {
    var h = host(url);
    if (!h || !cfg) { return false; }
    for (var i = 0; i < cfg.domains.length; i++) {
      var d = cfg.domains[i];
      if (h === d || h.slice(-(d.length + 1)) === "." + d) { return true; }
    }
    return false;
  }

  function Session(cfg, now) {
    this.cfg = cfg;
    this.last = now;
    this.phase = "browsing";
  }
  /** Un tocco, una pagina nuova, un tasto: si ricomincia a contare (e si annulla il conto alla rovescia). */
  Session.prototype.activity = function (now) {
    if (this.phase === "end") { return; }
    this.last = now;
    this.phase = "browsing";
  };
  /** { phase: "browsing" } | { phase: "countdown", left: secondi } | { phase: "end" } */
  Session.prototype.tick = function (now) {
    if (this.phase === "end") { return { phase: "end" }; }
    var idle = (now - this.last) / 1000, c = this.cfg;
    if (idle < c.idle_s) { this.phase = "browsing"; return { phase: "browsing" }; }
    var left = Math.ceil(c.idle_s + c.countdown_s - idle);
    if (left <= 0) { this.phase = "end"; return { phase: "end" }; }
    this.phase = "countdown";
    return { phase: "countdown", left: left };
  };
  Session.prototype.end = function () { this.phase = "end"; };

  function countdownText(left) {
    return "I contenuti riprendono tra " + left + (left === 1 ? " secondo" : " secondi");
  }

  return { normalize: normalize, allowed: allowed, host: host, cleanDomain: cleanDomain, Session: Session,
           countdownText: countdownText, zoneAt: zoneAt, zoneActive: zoneActive, zoneName: zoneName, DEFAULTS: DEFAULTS, MAX_PAGES: MAX_PAGES,
           MAX_ZONES: MAX_ZONES };
}));
