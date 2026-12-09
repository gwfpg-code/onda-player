/*
 * Onda – codici a barre: riconoscimento dello scanner, normalizzazione dei codici e ricerca nel catalogo.
 *
 * Unico codice per Onda (anteprima, prove: tests/js/onda-scanner.test.cjs) e Onda Player, che ne tiene una copia
 * IDENTICA in src/main/onda/onda-scanner.js (come onda-reactions.js): quando cambia qui va ricopiato là.
 * catalog.normalize() di Onda (Python) fa la stessa normalizzazione: vanno cambiati insieme.
 *
 * Scanner USB in modalità tastiera: "scrive" il codice molto più veloce di una persona (pochi millisecondi tra un
 * tasto e l'altro) e chiude con Invio. ScanDetector riconosce la raffica: dal secondo tasto veloce in poi i tasti
 * vanno trattenuti (non arrivano allo schermo); il primo passa, ma durante la riproduzione nessuno lo usa.
 * Con exclusive (impostazione del catalogo, di serie sì) lo schermo non riceve nessun tasto stampabile né Invio: il
 * primo carattere non arriva più alla pagina mostrata (prima a volte finiva in un campo di un'app).
 * prefix/suffix: caratteri che alcuni scanner aggiungono al codice (es. "]E0" o un carattere fisso), tolti prima
 * della ricerca.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) { module.exports = factory(); } else { root.OndaScanner = factory(); }
}(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var MAX_GAP_MS = 60;           // tra due tasti dello scanner (una persona veloce ne mette 80-150)
  var END_GAP_MS = 150;          // tra l'ultimo carattere e Invio (alcuni scanner aspettano un po')
  var MIN_LENGTH = 4;            // codici più corti: non sono codici a barre
  var MAX_LENGTH = 64;

  /** Codice letto → forma salvata nel catalogo. Solo cifre, da 9 a 12 (UPC-A, o un EAN-13 a cui Excel ha tolto gli
   *  zeri iniziali): zeri davanti fino a 13, come EAN-13. GTIN-14 con lo zero iniziale → EAN-13. EAN-8 e gli altri
   *  (Code 128, QR) restano come sono, senza spazi ai lati. */
  function normalize(raw) {
    var s = String(raw == null ? "" : raw).replace(/[\u0000-\u001f\u007f]/g, "").trim();
    if (/^\d+$/.test(s)) {
      if (s.length >= 9 && s.length <= 12) { s = "0000".slice(0, 13 - s.length) + s; }
      else if (s.length === 14 && s.charAt(0) === "0") { s = s.slice(1); }
    }
    return s.slice(0, MAX_LENGTH);
  }

  /** Toglie prefisso e suffisso aggiunti dallo scanner (solo se ci sono davvero, ai lati del codice). */
  function stripAffixes(raw, prefix, suffix) {
    var s = String(raw == null ? "" : raw);
    if (prefix && s.length > prefix.length && s.slice(0, prefix.length) === prefix) { s = s.slice(prefix.length); }
    if (suffix && s.length > suffix.length && s.slice(-suffix.length) === suffix) { s = s.slice(0, -suffix.length); }
    return s;
  }

  /** L'articolo è valido oggi? (date "AAAA-MM-GG", estremi compresi) */
  function validOn(product, today) {
    if (product.valid_from && today < product.valid_from) { return false; }
    if (product.valid_to && today > product.valid_to) { return false; }
    return true;
  }

  /** Cerca nel catalogo (pacchetto del player): prima tra i codici a barre, poi tra i codici articolo (un QR può
   *  contenere il codice articolo). Ritorna l'articolo o null. today: "AAAA-MM-GG" nel fuso della sede. */
  function lookup(catalog, raw, today) {
    var code = normalize(raw);
    if (!code || !catalog || !catalog.products) { return null; }
    var list = catalog.products, i, p;
    for (i = 0; i < list.length; i++) {
      p = list[i];
      if ((p.codes || []).indexOf(code) >= 0 && validOn(p, today)) { return p; }
    }
    for (i = 0; i < list.length; i++) {
      p = list[i];
      if (p.sku === code && validOn(p, today)) { return p; }
    }
    return null;
  }

  /**
   * Riconosce la raffica dello scanner tra i tasti premuti.
   * feed(key, t) con key = carattere stampabile oppure "Enter"/"Tab", t in millisecondi.
   * Ritorna {swallow: bool, code: string|null}: swallow = non far arrivare il tasto allo schermo.
   */
  function ScanDetector(opts) {
    opts = opts || {};
    this.maxGap = opts.maxGap || MAX_GAP_MS;
    this.endGap = opts.endGap || END_GAP_MS;
    this.minLength = opts.minLength || MIN_LENGTH;
    this.prefix = String(opts.prefix || "");
    this.suffix = String(opts.suffix || "");
    this.exclusive = !!opts.exclusive;
    this.buf = "";
    this.last = -Infinity;
    this.fast = 0;               // tasti arrivati di fila entro maxGap
  }
  ScanDetector.prototype.reset = function () { this.buf = ""; this.fast = 0; this.last = -Infinity; };
  ScanDetector.prototype.feed = function (key, t) {
    var gap = t - this.last;
    if (key === "Enter" || key === "Tab") {
      var code = this.buf, burst = this.fast >= this.minLength - 1 && gap <= this.endGap;
      this.reset();
      if (burst && code.length >= this.minLength) {
        return { swallow: true, code: normalize(stripAffixes(code, this.prefix, this.suffix)) || null };
      }
      return { swallow: this.exclusive, code: null };
    }
    if (typeof key !== "string" || key.length !== 1) {
      this.reset();
      return { swallow: false, code: null };     // frecce, Esc, tasti funzione: passano sempre
    }
    if (this.buf && gap <= this.maxGap && this.buf.length < MAX_LENGTH) {
      this.buf += key;
      this.fast += 1;
      this.last = t;
      return { swallow: true, code: null };
    }
    this.buf = key;              // primo tasto (o dopo una pausa): passa, non si sa ancora se è lo scanner
    this.fast = 0;
    this.last = t;
    return { swallow: this.exclusive, code: null };
  };

  /** Impronta di un codice non trovato (privacy: nel registro mai il codice in chiaro). Come catalog.code_hash. */
  function hashLabel(hexDigest) { return String(hexDigest || "").slice(0, 16); }

  return { normalize: normalize, lookup: lookup, validOn: validOn, ScanDetector: ScanDetector, hashLabel: hashLabel,
           stripAffixes: stripAffixes,
           MAX_GAP_MS: MAX_GAP_MS, MIN_LENGTH: MIN_LENGTH };
}));
