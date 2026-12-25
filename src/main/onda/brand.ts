/*
 * Onda Player - nome del partner con marchio proprio (Onda 0.127.0; AGPLv3, come il progetto originale).
 *
 * Onda manda a ogni contatto {name, console}: il nome con cui si presenta il player (schermata di abbinamento, barra,
 * titolo della finestra) e quello di Onda Console. Senza marchio del partner sono «Onda» e «Onda Console».
 */

/** Marchio arrivato da Onda: solo testo breve, senza caratteri di controllo (finisce nelle schermate del player). */
export function cleanBrand(b: any): { name: string; console: string } | null {
  const clean = (v: any, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max) : '');
  const name = clean(b?.name, 60);
  const consoleName = clean(b?.console, 80);
  return name ? { name, console: consoleName || 'Onda Console' } : null;
}
