/*
 * Onda Player - file condivisi fra le uscite di un PC con più monitor (Multi display, secondo giro del 26 dicembre
 * 2026; AGPLv3, come il progetto originale).
 *
 * Ogni uscita ha la sua libreria (il motore dice a ciascuna quali file togliere: una libreria unica perderebbe i file
 * ancora in onda sulle altre). Prima di scaricare un file con MD5 noto si guarda nelle librerie delle altre uscite:
 * se c'è lo stesso file (stesso nome, stesso MD5) si crea un collegamento fisso (hard link, stesso disco: niente spazio
 * in più) o, se il sistema non lo permette, una copia. Togliere il file da un'uscita toglie solo il suo collegamento.
 */
import { createHash } from 'crypto';
import { createReadStream, existsSync, promises as fsp } from 'fs';
import { join } from 'path';
import { siblingLibraries } from './output';

async function md5Of(path: string): Promise<string> {
  const hash = createHash('md5');
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk as Buffer);
  }
  return hash.digest('hex');
}

/** Mette in target il file saveAs di un'altra uscita, se c'è ed è quello giusto. true se fatto. */
export async function reuseFromSibling(lib: string, saveAs: string, md5: string, target: string): Promise<boolean> {
  if (!md5 || !saveAs || saveAs.includes('/') || saveAs.includes('\\') || saveAs.startsWith('.')) {
    return false;
  }
  for (const dir of siblingLibraries(lib)) {
    const candidate = join(dir, saveAs);
    try {
      if (!existsSync(candidate) || (await fsp.stat(candidate)).size === 0 || (await md5Of(candidate)) !== md5) {
        continue;
      }
      try {
        await fsp.link(candidate, target);
      } catch {
        await fsp.copyFile(candidate, target);
      }
      // controllo finale: un'altra uscita poteva sostituirlo nel frattempo
      if ((await md5Of(target)) === md5) {
        console.log(`[ONDA] File preso dall'altra uscita: ${saveAs}`);
        return true;
      }
      await fsp.rm(target, { force: true });
    } catch (e) {
      console.warn(`[ONDA] File dell'altra uscita non usato (${saveAs}):`, e instanceof Error ? e.message : String(e));
      await fsp.rm(target, { force: true }).catch(() => undefined);
    }
  }
  return false;
}
