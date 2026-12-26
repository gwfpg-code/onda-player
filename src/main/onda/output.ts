/*
 * Onda Player - uscite di un PC con più monitor (Multi display, Onda 0.131.0; AGPLv3, come il progetto originale).
 *
 * Un processo per uscita (proposta della roadmap: il nucleo di Xibo lavora per un display alla volta). L'uscita 1 è
 * il player di sempre; quando Onda chiede più uscite (config.outputs) avvia una copia di sé per ogni monitor in più:
 *   --output=N  --display=N  --device-key=<chiave dell'uscita 1>
 * Ogni copia ha cartella dati propria (userData-output-N, quindi anche il suo «single instance lock»), identità propria
 * (<chiave del PC>-oN), server interno sulla porta 9696 (uscita 1) o 9710+N (uscite 2…8: 9712–9718, lontano dal
 * webhook locale 9697 che è già aperto nei firewall delle immagini; sesta revisione). Monitor, aggiornamenti e controllo remoto sono del PC:
 * li fa solo l'uscita 1 (lo spegnimento del monitor su Windows vale per tutti i monitor).
 */
export const BASE_PORT = 9696;
export const EXTRA_PORT_BASE = 9710;
export const MAX_OUTPUTS = 8;

function argValue(argv: string[], name: string): string {
  const a = argv.find((x) => x.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3) : '';
}

/** Numero dell'uscita di questo processo (1 se non indicato o non valido). */
export function outputNumber(argv: string[] = process.argv): number {
  const n = Number(argValue(argv, 'output'));
  return Number.isInteger(n) && n >= 1 && n <= MAX_OUTPUTS ? n : 1;
}

/** Chiave dell'uscita 1 (il PC), passata dal supervisore alle copie; vuota nell'uscita 1. */
export function deviceKeyArg(argv: string[] = process.argv): string {
  const k = argValue(argv, 'device-key');
  return /^[A-Za-z0-9._-]{8,80}$/.test(k) ? k : '';
}

export function filePort(n: number = outputNumber()): number {
  return n >= 2 && n <= MAX_OUTPUTS ? EXTRA_PORT_BASE + n : BASE_PORT;
}

/** Porte dei server interni delle uscite: il webhook locale non può usarle. */
export function isFilePort(port: number): boolean {
  return port === BASE_PORT || (port >= EXTRA_PORT_BASE + 2 && port <= EXTRA_PORT_BASE + MAX_OUTPUTS);
}

export function outputKey(deviceKey: string, n: number): string {
  return n > 1 ? `${deviceKey}-o${n}` : deviceKey;
}

export function userDataFor(base: string, n: number): string {
  return n > 1 ? `${base}-output-${n}` : base;
}

/** Argomenti di una copia per l'uscita n: quelli di questo processo senza le opzioni dell'uscita, più le sue. */
export function childArgs(argv: string[], n: number, deviceKey: string): string[] {
  const ours = /^--(output|display|device-key)=/;
  return [...argv.slice(1).filter((a) => !ours.test(a)), `--output=${n}`, `--display=${n}`, `--device-key=${deviceKey}`];
}

/** Quante uscite chiede Onda, nei limiti di quelle che il PC ha. */
export function wantedOutputs(requested: unknown, monitors: number): number {
  const n = Math.floor(Number(requested) || 1);
  return Math.max(1, Math.min(n, MAX_OUTPUTS, Math.max(1, monitors)));
}

/** Librerie delle altre uscite dello stesso PC (secondo giro del 26 dicembre 2026): stessa cartella, nome
 *  xibo_library (uscita 1) o xibo_library-output-N. Servono a non riscaricare un file che un'altra uscita ha già. */
export function siblingLibraries(lib: string, max: number = MAX_OUTPUTS): string[] {
  const m = /^(.*xibo_library)(?:-output-([2-8]))?$/.exec(lib.replace(/[\\/]+$/, ''));
  if (!m) {
    return [];
  }
  const own = Number(m[2] || 1);
  const out: string[] = [];
  for (let n = 1; n <= max; n++) {
    if (n !== own) {
      out.push(n === 1 ? m[1] : `${m[1]}-output-${n}`);
    }
  }
  return out;
}
