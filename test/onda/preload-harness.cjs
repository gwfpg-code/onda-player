/* Il preload vero (dist/preload/index.js) in una finestra con la sandbox accesa, in Electron vero.
 * Uso: npm run build && sh scripts/test-preload.sh */
const { app, BrowserWindow, ipcMain } = require('electron');
const { writeFileSync } = require('fs');
const { join } = require('path');
const os = require('os');

let failed = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'ok  ' : 'NO  '} ${name} ${extra}`); if (!ok) failed++; };

app.whenReady().then(async () => {
  const logs = [], sent = [];
  let preloadError = '';
  ipcMain.handle('renderer-log', (_e, level, msg) => { logs.push([level, JSON.stringify(msg)]); });
  ipcMain.handle('get-config', () => ({ prova: 42 }));
  ipcMain.handle('onda-status', () => ({ state: 'linked' }));
  ipcMain.on('renderer-ready', () => sent.push('ready'));
  const win = new BrowserWindow({ show: false, webPreferences: {
    preload: join(__dirname, '../../dist/preload/index.js'), sandbox: true, webSecurity: true } });
  win.webContents.on('preload-error', (_e, p, err) => { preloadError = `${p}: ${err.message}`; });
  await win.loadURL('data:text/html,<h1>prova</h1>');
  const js = (s) => win.webContents.executeJavaScript(s);
  check('preload senza errori', !preloadError, preloadError);
  const keys = await js(`['apiHandler','playerAPI','ondaAPI','__extendedConsole'].map((k) => Object.keys(window[k] || {}).length)`);
  check('le quattro interfacce ci sono', keys.every((n) => n > 5), JSON.stringify(keys));
  check('chiamata al processo principale', (await js('window.apiHandler.getConfig()')).prova === 42);
  check('stato di Onda', (await js('window.ondaAPI.status()')).state === 'linked');
  await js(`window.playerAPI.notifyRendererReady(); window.__extendedConsole.error('messaggio di prova'); 1`);
  let got = null;
  await js(`window.playerAPI.onStateChange((v) => { window.stato = v; }); 1`);
  win.webContents.send('state-change', { a: 1 });
  await new Promise((r) => setTimeout(r, 1000));
  got = await js('JSON.stringify(window.stato)');
  check('avviso dal processo principale', got === '{"a":1}', got);
  check('renderer-ready ricevuto', sent.includes('ready'));
  check('registro inoltrato', logs.some(([l, m]) => l === 'error' && m.includes('messaggio di prova')), JSON.stringify(logs).slice(0, 200));
  check('la pagina non vede Node', await js(`typeof require === 'undefined' && typeof process === 'undefined'`));

  // la sandbox è accesa davvero: un preload che prova a leggere i file non ci riesce
  const spy = join(os.tmpdir(), 'spia.js');
  writeFileSync(spy, `let r; try { require('fs').readFileSync('/etc/hostname'); r = 'letto'; } catch (e) { r = 'chiuso'; }
    require('electron').contextBridge.exposeInMainWorld('spia', { r, sandboxed: process.sandboxed });`);
  const w2 = new BrowserWindow({ show: false, webPreferences: { preload: spy, sandbox: true } });
  await w2.loadURL('data:text/html,x');
  const s = await w2.webContents.executeJavaScript('({ ...window.spia })');
  check('niente file dal preload con la sandbox', s.r === 'chiuso' && s.sandboxed === true, JSON.stringify(s));
  console.log(failed ? `FALLITI ${failed}` : 'DONE');
  app.exit(failed ? 1 : 0);
}).catch((e) => { console.log('ERRORE', e.stack); app.exit(1); });
