/*
 * Onda Player - sorgente locale (secondo giro del 26 dicembre 2026; AGPLv3, come il progetto originale).
 *
 * App «Sorgente locale» di Onda: il video di una scheda di acquisizione HDMI o di una chiavetta video collegata al PC.
 * Onda mette nel layout l'indirizzo http://127.0.0.1:<porta>/onda/capture?label=…&audio=0|1&fit=contain|cover
 * (pagina di questo server interno, anche senza rete). La pagina sceglie il dispositivo il cui nome contiene «label»
 * (vuoto: il primo), lo mostra a tutta la zona e riprova da sola se il dispositivo si stacca o non c'è ancora.
 * Il permesso di usare la videocamera lo ha solo questa pagina (webguard.ts captureAllowed).
 */
export function capturePage(): string {
  return `<!doctype html><html lang="it"><head><meta charset="utf-8"><title>Sorgente locale</title>
<style>html,body{margin:0;height:100%;background:#000;overflow:hidden}
video{width:100%;height:100%;display:block;object-fit:contain}video.cover{object-fit:cover}
#msg{position:absolute;inset:auto 0 8%;text-align:center;color:#ddd;font:600 2.2vmin system-ui,sans-serif;
padding:0 6%}</style></head><body><video autoplay playsinline></video><div id="msg"></div>
<script src="/onda/capture.js"></script></body></html>`;
}

/* Stato riferito dalla pagina (schede video viste, esito dell'ultima apertura): va a Onda nell'hello, che suggerisce
 * i nomi nell'app «Sorgente locale» e avvisa nella scheda dello schermo se la sorgente manca. */
export interface CaptureStatus { devices: string[]; state: 'playing' | 'missing' | 'error'; label: string; error: string; at: string }
let status: CaptureStatus | null = null;

export function noteCapture(body: unknown): void {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const state = `${b.state || ''}`;
  if (state !== 'playing' && state !== 'missing' && state !== 'error') {
    return;
  }
  status = {
    devices: (Array.isArray(b.devices) ? b.devices : []).filter((d) => typeof d === 'string' && d.trim())
      .slice(0, 8).map((d) => `${d}`.slice(0, 80)),
    state, label: `${b.label || ''}`.slice(0, 80), error: `${b.error || ''}`.slice(0, 120), at: new Date().toISOString(),
  };
}

export function captureReport(): CaptureStatus | undefined {
  return status || undefined;
}

export const CAPTURE_SCRIPT = `(function () {
  var q = new URLSearchParams(location.search);
  var label = (q.get('label') || '').toLowerCase(), audio = q.get('audio') === '1';
  var video = document.querySelector('video'), msg = document.getElementById('msg'), stream = null, timer = null;
  if (q.get('fit') === 'cover') { video.className = 'cover'; }
  video.muted = !audio;
  function say(t) { msg.textContent = t || ''; }
  function names() {
    return navigator.mediaDevices.enumerateDevices().then(function (all) {
      return all.filter(function (d) { return d.kind === 'videoinput' && d.label; }).map(function (d) { return d.label; });
    }).catch(function () { return []; });
  }
  function report(state, error) {
    names().then(function (devices) {
      fetch('/onda/capture/status', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state: state, devices: devices, label: q.get('label') || '', error: error || '' }) })
        .catch(function () {});
    });
  }
  function stop() { if (stream) { stream.getTracks().forEach(function (t) { t.stop(); }); stream = null; } }
  function retry(t) { stop(); say(t); clearTimeout(timer); timer = setTimeout(start, 10000); }
  var busy = false;
  function open(deviceId, audioId) {
    var v = { width: { ideal: 1920 }, height: { ideal: 1080 } };
    if (deviceId) { v.deviceId = { exact: deviceId }; }
    // l'audio è solo quello della scheda scelta (stesso gruppo del video): mai il microfono predefinito del PC
    return navigator.mediaDevices.getUserMedia({ video: v, audio: audioId ? { deviceId: { exact: audioId } } : false });
  }
  function withAudio(s) {
    if (!audio) { return s; }
    var cur = s.getVideoTracks()[0], set = cur ? cur.getSettings() : {};
    return navigator.mediaDevices.enumerateDevices().then(function (all) {
      var mic = all.filter(function (d) { return d.kind === 'audioinput' && set.groupId && d.groupId === set.groupId &&
        d.deviceId !== 'default' && d.deviceId !== 'communications'; })[0];
      if (!mic) { return s; }
      stop();
      return open(set.deviceId, mic.deviceId).then(function (s2) { stream = s2; return s2; });
    });
  }
  function start() {
    if (busy) { return; }
    busy = true;
    clearTimeout(timer);
    open(null).then(function (s) {
      stream = s;
      if (!label) { return s; }
      return navigator.mediaDevices.enumerateDevices().then(function (all) {
        var cams = all.filter(function (d) { return d.kind === 'videoinput'; });
        var want = cams.filter(function (d) { return d.label.toLowerCase().indexOf(label) >= 0; })[0];
        if (!want) { throw new Error('Sorgente «' + q.get('label') + '» non trovata. Collegate: ' +
          (cams.map(function (d) { return d.label; }).join(', ') || 'nessuna')); }
        var cur = s.getVideoTracks()[0];
        if (cur && cur.getSettings().deviceId === want.deviceId) { return s; }
        stop();
        return open(want.deviceId).then(function (s2) { stream = s2; return s2; });
      });
    }).then(withAudio).then(function (s) {
      busy = false;
      say('');
      report('playing');
      video.srcObject = s;
      var p = video.play(); if (p && p.catch) { p.catch(function () {}); }
      s.getVideoTracks().forEach(function (t) { t.onended = function () { report('error', 'scollegata'); retry('Sorgente scollegata: riprovo…'); }; });
    }).catch(function (e) {
      busy = false;
      report(e && e.message && e.message.indexOf('Sorgente') === 0 ? 'missing' : 'error', (e && e.name) || '');
      retry(e && e.message && e.message.indexOf('Sorgente') === 0 ? e.message + ' (riprovo)'
        : 'Sorgente locale non disponibile (' + ((e && e.name) || 'errore') + '): riprovo…');
    });
  }
  if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
    navigator.mediaDevices.addEventListener('devicechange', function () { if (!stream) { start(); } });
  }
  start();
})();`;
