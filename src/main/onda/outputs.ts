/*
 * Onda Player - supervisore delle uscite in più (Multi display, Onda 0.131.0; AGPLv3, come il progetto originale).
 * Gira solo nell'uscita 1: avvia, riavvia (dopo 10 secondi se una copia si chiude) e ferma le copie per i monitor
 * in più. Le regole pure sono in output.ts.
 */
import { ChildProcess, spawn } from 'child_process';
import { app, screen } from 'electron';
import { childArgs, outputNumber, wantedOutputs } from './output';

const children = new Map<number, ChildProcess>();
const timers = new Map<number, NodeJS.Timeout>();
let want = 1;
let deviceKey = '';
let ondaUrl = '';
let deviceSecret = '';
let quitting = false;

function start(n: number) {
  if (children.has(n) || quitting || n > want) {
    return;
  }
  const child = spawn(process.execPath, childArgs(process.argv, n, deviceKey),
    { stdio: 'ignore', detached: false, env: { ...process.env, ONDA_URL: ondaUrl, ONDA_DEVICE_SECRET: deviceSecret } });
  children.set(n, child);
  console.log(`[ONDA] Multi display: avviata l'uscita ${n} (pid ${child.pid})`);
  child.on('exit', (code) => {
    children.delete(n);
    if (!quitting && n <= want) {
      console.warn(`[ONDA] Multi display: l'uscita ${n} si è chiusa (${code}), riparte tra 10 secondi`);
      timers.set(n, setTimeout(() => { timers.delete(n); start(n); }, 10000));
    }
  });
}

function stop(n: number) {
  clearTimeout(timers.get(n));
  timers.delete(n);
  const c = children.get(n);
  children.delete(n);
  if (c && !c.killed) {
    console.log(`[ONDA] Multi display: fermata l'uscita ${n}`);
    c.kill();
  }
}

/** Dalla configurazione di Onda (config.outputs): quante uscite tenere accese. Solo nell'uscita 1. */
export function syncOutputs(requested: unknown, key: string, url: string, secret: string) {
  if (outputNumber() !== 1 || !key || !url || !secret) {
    return;
  }
  deviceKey = key;
  ondaUrl = url;
  // sesta revisione: la copia dimostra a Onda di essere di questo PC con il segreto dell'uscita 1, che passa
  // nell'ambiente (leggibile solo dallo stesso utente), mai negli argomenti (visibili a tutti in ps)
  deviceSecret = secret;
  want = wantedOutputs(requested, screen.getAllDisplays().length);
  for (let n = 2; n <= 8; n++) {
    if (n <= want) {
      start(n);
    } else if (children.has(n) || timers.has(n)) {
      stop(n);
    }
  }
}

export function outputsState() {
  return { want, running: [...children.keys()].sort() };
}

app.on('will-quit', () => {
  quitting = true;
  for (const n of [...children.keys(), ...timers.keys()]) {
    stop(n);
  }
});
