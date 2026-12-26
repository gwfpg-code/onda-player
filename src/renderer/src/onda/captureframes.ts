/*
 * Onda Player - sorgente locale nei layout (secondo giro del 26 dicembre 2026; AGPLv3).
 *
 * Il renderer di Xibo crea da sé gli iframe delle pagine web, senza «allow»: Chromium non dà la videocamera a un
 * frame di un'altra origine senza quell'attributo. Per le sole pagine della sorgente locale (/onda/capture del server
 * interno) lo aggiungiamo e ricarichiamo il frame; il permesso vero lo decide comunque webguard.ts (captureAllowed).
 */
const CAPTURE = /^http:\/\/(127\.0\.0\.1|localhost):\d+\/onda\/capture\?/;

function fix(f: HTMLIFrameElement) {
  const src = f.getAttribute('src') || '';
  if (!CAPTURE.test(src) || f.dataset.ondaCapture === '1') {
    return;
  }
  f.dataset.ondaCapture = '1';
  f.setAttribute('allow', 'camera; microphone; autoplay');
  f.setAttribute('src', src);          // l'attributo vale dalla prossima navigazione
}

export function initCaptureFrames() {
  document.querySelectorAll('iframe').forEach((f) => fix(f as HTMLIFrameElement));
  new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === 'attributes' && m.target instanceof HTMLIFrameElement) {
        fix(m.target);
      }
      m.addedNodes.forEach((n) => {
        if (n instanceof HTMLIFrameElement) {
          fix(n);
        } else if (n instanceof HTMLElement) {
          n.querySelectorAll('iframe').forEach((f) => fix(f as HTMLIFrameElement));
        }
      });
    }
  }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['src'] });
}
