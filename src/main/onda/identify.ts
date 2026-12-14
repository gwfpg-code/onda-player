/*
 * Onda Player - «Identifica» dal pannello di Onda (AGPLv3, come il progetto originale).
 * Pagina con il nome dello schermo e la sede, mostrata su ogni monitor. Modulo puro (niente Electron): si prova con node.
 */

export const IDENTIFY_MAX_S = 120;

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as any)[c]);
}

/** Secondi di permanenza (5-120, di serie 30). */
export function identifySeconds(msg: any): number {
  return Math.max(5, Math.min(IDENTIFY_MAX_S, Number(msg?.seconds) || 30));
}

/** Pagina per il monitor `index` (da 0); con più monitor dice anche quale. */
export function identifyHtml(msg: any, index: number, many: boolean): string {
  const name = esc(`${msg?.name || ''}`.slice(0, 120));
  const site = esc(`${msg?.site || ''}`.slice(0, 120));
  const extra = many ? `${site ? ' · ' : ''}monitor ${index + 1}` : '';
  return `<html><body style="margin:0;display:flex;flex-direction:column;align-items:center;justify-content:center;
    height:100vh;background:rgba(23,22,27,.88);font-family:system-ui;color:#fff;text-align:center;padding:6vmin;box-sizing:border-box">
    <div style="font:700 11vmin system-ui;color:#C8A15A;line-height:1.1">${name}</div>
    <div style="font-size:5vmin;margin-top:3vmin;opacity:.85">${site}${extra}</div></body></html>`;
}
