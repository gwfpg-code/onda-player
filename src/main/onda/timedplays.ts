/*
 * Onda Player - comparse dei contenuti a tempo per i report (Onda 0.127.0; AGPLv3, come il progetto originale).
 *
 * Il regista nel renderer (onda/director.ts) segnala ogni comparsa di una zona a tempo: {zone, start, seconds}. Le
 * teniamo qui (al massimo MAX, le più vecchie si perdono) e le diamo a Onda nell'hello (timed_plays); dopo un hello
 * riuscito si tolgono quelle mandate. Onda le somma nei report di riproduzione come quelle di Onda Player Web.
 */
export const MAX = 500;
let pending: Array<{ zone: string; start: string; seconds: number }> = [];

/** Una comparsa dal renderer: controllata, perché arriva da una pagina. */
export function addTimedPlay(r: any) {
  const zone = typeof r?.zone === 'string' ? r.zone.slice(0, 40) : '';
  const start = typeof r?.start === 'string' && !Number.isNaN(Date.parse(r.start)) ? r.start.slice(0, 40) : '';
  const seconds = Math.max(0, Math.min(3600, Math.round(Number(r?.seconds) || 0)));
  if (!zone || !start || !seconds) {
    return;
  }
  pending.push({ zone, start, seconds });
  if (pending.length > MAX) {
    pending = pending.slice(-MAX);
  }
}

/** Quelle da mandare adesso (copia). */
export function timedReport() {
  return pending.slice();
}

/** Hello riuscito: via quelle mandate (ne possono essere arrivate altre nel frattempo). */
export function timedSent(sent: Array<unknown>) {
  pending = pending.filter((x) => !sent.includes(x));
}
