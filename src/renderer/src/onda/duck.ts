/*
 * Onda Player - audio dei contenuti abbassato durante le chiamate della coda (AGPLv3, come il progetto originale).
 *
 * Il monitor di sala della gestione code (pagina del server della coda in un widget «pagina web») chiede alla finestra
 * del player, con postMessage {onda: "coda-duck", on: true|false}, di abbassare l'audio di video e musica mentre suona
 * l'avviso e la voce annuncia il numero; poi lo rimette com'era. Al massimo 20 secondi: se il messaggio di fine non
 * arriva (pagina ricaricata, rete) l'audio torna da solo. Il messaggio può arrivare da qualsiasi pagina: abbassa
 * soltanto il volume, per poco.
 */
const LEVEL = 0.15;
const MAX_MS = 20000;
let saved: Map<HTMLMediaElement, number> | null = null;
let timer: number | undefined;

function restore() {
  if (timer !== undefined) {
    window.clearTimeout(timer);
    timer = undefined;
  }
  saved?.forEach((v, el) => {
    try { el.volume = v; } catch { /* elemento tolto */ }
  });
  saved = null;
}

function lower() {
  saved = saved || new Map();
  document.querySelectorAll<HTMLMediaElement>('video, audio').forEach((el) => {
    if (!saved!.has(el)) {
      saved!.set(el, el.volume);
    }
    el.volume = Math.min(el.volume, LEVEL);
  });
  if (timer !== undefined) {
    window.clearTimeout(timer);
  }
  timer = window.setTimeout(restore, MAX_MS);
}

export function initQueueDuck() {
  window.addEventListener('message', (e: MessageEvent) => {
    const d = e.data;
    if (!d || typeof d !== 'object' || d.onda !== 'coda-duck') {
      return;
    }
    if (d.on) {
      lower();
    } else {
      restore();
    }
  });
}
