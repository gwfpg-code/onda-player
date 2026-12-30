/*
 * Prova dello schermo touch di Onda Player in Electron vero (scripts/test-touch.sh, in CI .github/workflows/onda-test.yml):
 * il codice vero di src/main/onda/touch.ts (con onda-touch.js), una finestra che fa da "loop" e siti https finti.
 * Scrive su stdout righe "STEP <nome> ok" e alla fine "DONE"; ogni errore → "FAIL <messaggio>" ed esce con 1.
 */
"use strict";
const { app, BrowserWindow, session, protocol } = require("electron");
const stubs = require(process.env.STUBS);

app.commandLine.appendSwitch("no-sandbox");
const SITES = {
  "https://bottega.example/": '<h1 id="t">Bottega home</h1><a id="lavori" href="https://bottega.example/lavori">Lavori</a>',
  "https://bottega.example/lavori": '<h1 id="t">I nostri lavori</h1>',
  "https://prenota.example/": '<h1 id="t">Prenota</h1>',
  "https://altro.example/": '<h1 id="t">Pagina vietata</h1>',
};
const hits = {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 15000, what = "") {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) { return; } await sleep(100); }
  throw new Error("tempo scaduto: " + what);
}
function step(n) { console.log("STEP " + n + " ok"); }
function check(c, msg) { if (!c) { throw new Error(msg); } }

app.whenReady().then(async () => {
  try {
    session.fromPartition("onda-touch").protocol.handle("https", (req) => {
      hits[req.url] = (hits[req.url] || 0) + 1;
      const body = SITES[req.url];
      return new Response(body || "no", { status: body ? 200 : 404, headers: { "content-type": "text/html" } });
    });
    const win = new BrowserWindow({ width: 1000, height: 700, show: true, backgroundColor: "#000" });
    await win.loadURL("data:text/html,<body style='background:%23336'><h1 style='color:white'>Loop</h1></body>");
    const T = require(process.env.PLAYER_MODULE);
    const keys = [];
    T.attachTouch(win, (e, input) => keys.push(input.key));
    const views = () => win.contentView.children;
    const chrome = views()[0];
    // con userGesture: come un tocco vero (senza, Chromium salta nella cronologia le pagine lasciate da uno script)
    const js = (v, code) => v.webContents.executeJavaScript(code, true);
    await until(() => !chrome.webContents.isLoading() && js(chrome, "!!window.render"), 10000, "chrome");
    await sleep(300);
    // invito visibile, chrome a tutto schermo
    check(await js(chrome, "!document.getElementById('invite').hidden"), "invito non visibile");
    check(await js(chrome, "document.getElementById('invite').textContent") === stubs.settings.touch.invite, "testo invito");
    // la barra del menu cambia l'area utile senza 'resize': le viste devono seguirla lo stesso
    const sizes = [];
    win.on("resize", () => sizes.push("resize " + JSON.stringify(win.getContentBounds())));
    await until(() => {
      sizes.push(JSON.stringify([chrome.getBounds(), win.getContentBounds(), win.getBounds()]));
      return chrome.getBounds().height === win.getContentBounds().height;
    }, 5000, "chrome non a tutto schermo").catch((e) => { throw new Error(e.message + " " + [...new Set(sizes)].slice(-6).join(" | ")); });
    // l'area utile che cambia senza 'resize', provocata sempre: sotto xvfb la barra del menu a volte non la cambia
    const real = win.getContentBounds.bind(win);
    for (const less of [27, 0]) {
      win.getContentBounds = () => { const b = real(); return { ...b, height: b.height - less }; };
      await until(() => chrome.getBounds().height === win.getContentBounds().height, 5000,
        "area utile cambiata di " + less + " senza resize: viste con le misure vecchie");
    }
    delete win.getContentBounds;
    step("invito");

    // tocco: si apre la prima pagina, audio del loop spento, barra in basso
    const click = async (v, x, y) => {
      v.webContents.sendInputEvent({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
      v.webContents.sendInputEvent({ type: "mouseUp", x, y, button: "left", clickCount: 1 });
    };
    await click(chrome, 500, 300);
    await until(() => T.touchState().active, 5000, "apertura");
    const browse = views().find((v) => v !== chrome);
    check(browse, "vista della pagina mancante");
    check(views()[views().length - 1] === chrome, "la barra non è sopra la pagina");
    await until(() => browse.webContents.getURL() === "https://bottega.example/", 10000, "prima pagina");
    check(win.webContents.isAudioMuted(), "audio del loop non spento");
    check(chrome.getBounds().height === 76, "barra: altezza " + chrome.getBounds().height);
    check(await js(chrome, "document.querySelectorAll('#pages button').length") === 2, "pulsanti delle pagine");
    step("apertura");

    // link nello stesso dominio e Indietro dalla barra
    await js(browse, "document.getElementById('lavori').click()");
    await until(() => browse.webContents.getURL() === "https://bottega.example/lavori", 10000, "link");
    await until(() => js(chrome, "!document.getElementById('back').disabled"), 5000, "Indietro attivo");
    await js(chrome, "document.getElementById('back').click()");
    await until(() => browse.webContents.getURL() === "https://bottega.example/", 10000, "Indietro");
    step("navigazione");

    // fuori dai domini ammessi: né link né finestre nuove; una finestra nuova ammessa si apre qui
    await js(browse, "location.href = 'https://altro.example/'");
    await sleep(1000);
    check(!hits["https://altro.example/"] && browse.webContents.getURL() === "https://bottega.example/", "sito non ammesso aperto");
    await js(browse, "window.open('https://altro.example/')");
    await sleep(800);
    check(!hits["https://altro.example/"], "finestra verso sito non ammesso");
    await js(browse, "window.open('https://prenota.example/')");
    await until(() => browse.webContents.getURL() === "https://prenota.example/", 5000, "finestra ammessa");
    check(BrowserWindow.getAllWindows().length === 1, "si è aperta una finestra nuova");
    step("domini");

    // permessi negati, pagina dalla barra
    const perm = await js(browse, "navigator.permissions.query({name:'geolocation'}).then(r => r.state).catch(() => 'denied')");
    check(perm !== "granted", "permesso concesso");
    await js(chrome, "document.querySelectorAll('#pages button')[0].click()");
    await until(() => browse.webContents.getURL() === "https://bottega.example/", 5000, "pagina dalla barra");
    step("barra");

    // scanner mentre si naviga: i tasti della pagina passano al lettore
    browse.webContents.focus();
    for (const k of "123") { browse.webContents.sendInputEvent({ type: "keyDown", keyCode: k }); }
    await sleep(200);
    check(keys.join("") .includes("123"), "tasti non inoltrati allo scanner: " + keys.join(""));
    step("scanner");

    // cookie della navigazione: ci sono durante, spariscono alla fine
    await js(browse, "document.cookie = 'prova=1; max-age=3600'");
    await until(async () => (await session.fromPartition("onda-touch").cookies.get({})).length > 0, 5000, "cookie");

    // inattività: conto alla rovescia (idle 15 s), un tocco lo annulla
    await until(() => js(chrome, "!document.getElementById('cd').hidden"), 20000, "conto alla rovescia");
    check(/^I contenuti riprendono tra \d+ second/.test(await js(chrome, "document.getElementById('cdt').textContent")), "testo");
    check(chrome.getBounds().height === win.getContentBounds().height, "avviso non a tutto schermo");
    await click(chrome, 500, 300);
    await until(() => js(chrome, "document.getElementById('cd').hidden"), 5000, "annullato");
    check(T.touchState().active, "chiusa dopo il tocco sull'avviso");
    step("conto alla rovescia");

    // di nuovo nessun tocco: fine, via la pagina e i suoi dati, torna l'audio e l'invito
    await until(() => !T.touchState().active, 25000, "fine");
    check(views().length === 1 && views()[0] === chrome, "pagina non tolta");
    check(!win.webContents.isAudioMuted(), "audio non tornato");
    await until(async () => (await session.fromPartition("onda-touch").cookies.get({})).length === 0, 5000, "cookie cancellati");
    await until(() => js(chrome, "!document.getElementById('invite').hidden"), 3000, "invito");
    const rep = T.touchReport();
    check(rep && rep.sessions === 1 && rep.seconds >= 30, "uso: " + JSON.stringify(rep));
    T.touchSent(rep);
    check(T.touchReport() === undefined, "uso non azzerato");
    step("fine");

    // un evento (reazione) chiude la navigazione; fuori orario non si apre
    await click(chrome, 500, 300);
    await until(() => T.touchState().active, 5000, "riapertura");
    T.closeTouch();
    check(!T.touchState().active, "non chiusa");
    stubs.settings.hours = { timezone: "Europe/Rome", week: [null, null, null, null, null, null, null] };
    stubs.settings.touch = { ...stubs.settings.touch, invite: "Altro invito" };     // cambia la chiave: si rilegge
    T.applyTouchConfig();
    await sleep(300);
    check(T.touchState().mode === "off" && !chrome.getVisible(), "fuori orario visibile");
    stubs.settings.hours = null;
    stubs.settings.touch = null;
    T.applyTouchConfig();
    check(T.touchState().mode === "off", "spenta ma attiva");
    step("eventi e orari");

    // zone tocco (onda.26): un tocco in una zona è l'evento touch.zone, non apre la navigazione; altrove si apre
    stubs.settings.touch = { pages: [{ label: "Bottega", url: "https://bottega.example/" }], idle_s: 15, countdown_s: 4,
      invite: "", show_zones: true, zones: [{ name: "Promo", left: 0, top: 0, width: 0.3, height: 0.4 },
                                            { name: "Prenota", left: 0.7, top: 0.6, width: 0.3, height: 0.4 }] };
    T.applyTouchConfig();
    await sleep(300);
    check(chrome.getVisible() && T.touchState().mode === "idle", "zone: schermo touch non in attesa");
    check(await js(chrome, "document.querySelectorAll('#zones .tz').length") === 2, "bordi delle zone");
    await click(chrome, 100, 100);
    await until(() => stubs.sent.length === 1, 3000, "evento della zona");
    check(stubs.sent[0].source === "SRC-TOUCH" && stubs.sent[0].ip === "touch", "fonte: " + JSON.stringify(stubs.sent[0]));
    check(stubs.sent[0].event.type === "touch.zone" && stubs.sent[0].event.data.zone === "Promo", "evento: " + JSON.stringify(stubs.sent[0]));
    check(!T.touchState().active, "la zona ha aperto la navigazione");
    await click(chrome, 120, 110);                             // doppio tocco: un evento solo
    await sleep(300);
    check(stubs.sent.length === 1, "doppio tocco contato due volte");
    await click(chrome, 900, 600);
    await until(() => stubs.sent.length === 2 && stubs.sent[1].event.data.zone === "Prenota", 3000, "seconda zona");
    await click(chrome, 500, 300);                             // fuori dalle zone: navigazione
    await until(() => T.touchState().active, 5000, "apertura fuori dalle zone");
    check(await js(chrome, "document.getElementById('zones').hidden"), "bordi visibili durante la navigazione");
    T.closeTouch();
    // senza fonte per touch.zone: niente evento, solo un avviso
    const keep = stubs.pkg.sources;
    stubs.pkg.sources = [{ id: "SRC-SCANNER", types: ["barcode.scanned"] }];
    await sleep(900);
    await click(chrome, 100, 100);
    await until(() => T.touchState().zoneTaps.some((z) => z.result === "no_source"), 3000, "senza fonte");
    check(stubs.sent.length === 2, "evento senza fonte");
    stubs.pkg.sources = keep;
    // solo zone, nessuna pagina: fuori dalle zone non si apre niente
    stubs.settings.touch = { ...stubs.settings.touch, pages: [] };
    T.applyTouchConfig();
    await sleep(300);
    check(T.touchState().mode === "idle", "solo zone: non in attesa");
    await click(chrome, 500, 300);
    await sleep(500);
    check(!T.touchState().active && stubs.sent.length === 2, "solo zone: si è aperto qualcosa");
    step("zone");
    console.log("DONE");
    app.exit(0);
  } catch (e) {
    console.log("FAIL " + (e && e.stack || e));
    app.exit(1);
  }
});
