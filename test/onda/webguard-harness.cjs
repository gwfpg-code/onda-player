/*
 * Prova delle protezioni della finestra del player in Electron vero (scripts/test-webguard.sh, in CI
 * .github/workflows/onda-test.yml): il codice vero di src/main/onda/webguard.ts, una finestra che fa da player
 * (pagina file:// con un contatore) e un sito esterno ostile in un iframe (http://sito.test, servito qui).
 * Scrive su stdout righe "STEP <nome> ok" e alla fine "DONE"; ogni errore → "FAIL <messaggio>" ed esce con 1.
 */
"use strict";
const { app, BrowserWindow, session } = require("electron");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");

app.commandLine.appendSwitch("no-sandbox");
app.commandLine.appendSwitch("use-fake-device-for-media-stream");      // videocamera finta per la sorgente locale
app.commandLine.appendSwitch("host-resolver-rules", "MAP *.test 127.0.0.1");
const hits = {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 15000, what = "") {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) { return; } await sleep(100); }
  throw new Error("tempo scaduto: " + what);
}
function step(n) { console.log("STEP " + n + " ok"); }
function check(c, msg) { if (!c) { throw new Error(msg); } }
function listen(port, handler) {
  return new Promise((res) => { const s = http.createServer(handler); s.listen(port, "127.0.0.1", () => res(s)); });
}

const HOSTILE = `<!doctype html><body><h1>Sito esterno</h1><script>
window.out = {};
fetch("http://localhost:9696/info").then(r => r.text()).then(t => out.info = t, e => out.info = "BLOCCATA");
navigator.geolocation.getCurrentPosition(() => out.geo = "CONCESSA", (e) => out.geo = "NEGATA:" + e.code);
// sorgente locale (Onda 0.132.0): la videocamera è solo della pagina /onda/capture del server interno
// (una pagina http non ha nemmeno navigator.mediaDevices: vale come negata)
if (navigator.mediaDevices) {
  navigator.mediaDevices.getUserMedia({ video: true }).then(() => out.cam = "CONCESSA", (e) => out.cam = "NEGATA:" + e.name);
} else { out.cam = "NEGATA:senza-api"; }
fetch("http://localhost:9696/onda/capture/status", { method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ state: "playing", devices: ["finta"] }) }).then(() => out.status = "ARRIVATA", () => out.status = "BLOCCATA");
const cf = document.createElement("iframe"); cf.allow = "camera"; cf.src = "http://localhost:9696/onda/capture?ostile";
document.body.appendChild(cf);
navigator.permissions.query({ name: "geolocation" }).then(p => out.perm = p.state, () => out.perm = "errore");
// frame about:srcdoc e blob: creati dalla pagina esterna: sono suoi, non del player (quarta revisione)
const sd = document.createElement("iframe");
sd.srcdoc = "<script>fetch('http://localhost:9696/info?srcdoc').then(r=>r.text()).then(t=>parent.out.srcdoc=t,()=>parent.out.srcdoc='BLOCCATA')<\\/script>";
document.body.appendChild(sd);
const bl = URL.createObjectURL(new Blob(["<script>fetch('http://localhost:9696/info?blob').then(r=>r.text()).then(t=>parent.out.blob=t,()=>parent.out.blob='BLOCCATA')<\\/script>"], { type: "text/html" }));
const bf = document.createElement("iframe"); bf.src = bl; document.body.appendChild(bf);
</script></body>`;

app.whenReady().then(async () => {
  try {
    const G = require(process.env.WEBGUARD_MODULE);
    // finto server interno del player (porta 9696) e sito esterno
    const CAM = `<!doctype html><body><script>navigator.mediaDevices.getUserMedia({ video: true })
      .then(() => window.cam = "CONCESSA", (e) => window.cam = "NEGATA:" + e.name);</script></body>`;
    await listen(9696, (req, res) => { hits["9696" + req.url] = (hits["9696" + req.url] || 0) + 1;
      if (req.url.startsWith("/onda/capture?") || req.url.startsWith("/altra-pagina")) {
        res.writeHead(200, { "content-type": "text/html" }); return res.end(CAM); }
      res.writeHead(200, { "access-control-allow-origin": "*" }); res.end("SEGRETO-DEL-PLAYER"); });
    const site = await listen(0, (req, res) => {
      hits[req.url] = (hits[req.url] || 0) + 1;
      if (req.url === "/file.bin") { res.writeHead(200, { "content-type": "application/octet-stream",
        "content-disposition": "attachment; filename=file.bin" }); return res.end("x".repeat(1000)); }
      res.writeHead(200, { "content-type": "text/html" }); res.end(req.url === "/" ? HOSTILE : "<h1>rapito</h1>");
    });
    const port = site.address().port;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "onda-wg-"));
    const page = path.join(dir, "player.html");
    fs.writeFileSync(page, `<!doctype html><body style="background:#123;color:#fff"><h1>Player</h1>
      <iframe id="f" src="http://sito.test:${port}/" style="width:600px;height:300px"></iframe>
      <iframe id="c" allow="camera; microphone" src="http://localhost:9696/onda/capture?label=" style="width:200px;height:100px"></iframe>
      <iframe id="a" allow="camera; microphone" src="http://localhost:9696/altra-pagina" style="width:200px;height:100px"></iframe>
      <script>window.ticks = 0; setInterval(() => window.ticks++, 50);</script></body>`);
    const win = new BrowserWindow({ width: 1000, height: 700, show: true, backgroundColor: "#000",
      webPreferences: { sandbox: false, webSecurity: true } });
    G.installWebGuard(session.defaultSession);
    G.installFrameGuards(win.webContents);
    let downloads = 0, prevented = 0;
    session.defaultSession.on("will-download", (e) => { downloads++; if (e.defaultPrevented) { prevented++; } });
    await win.loadFile(page);
    const frame = () => win.webContents.mainFrame.frames[0];
    await until(() => frame() && frame().url.startsWith("http://sito.test"), 15000, "iframe esterno caricato");
    await until(async () => { const o = await frame().executeJavaScript("JSON.stringify(window.out||{})");
      const v = JSON.parse(o); return v.info && v.geo && v.perm && v.srcdoc && v.blob && v.cam && v.status; }, 15000, "risultati della pagina esterna");
    const out = JSON.parse(await frame().executeJavaScript("JSON.stringify(window.out)"));
    check(out.info === "BLOCCATA" && !hits["9696/info"], "server interno raggiunto dalla pagina esterna: " + out.info);
    step("server interno irraggiungibile");
    check(out.srcdoc === "BLOCCATA" && out.blob === "BLOCCATA" && !hits["9696/info?srcdoc"] && !hits["9696/info?blob"],
      "server interno raggiunto da un frame srcdoc/blob della pagina esterna: " + out.srcdoc + " / " + out.blob);
    step("frame srcdoc e blob della pagina esterna fermati");
    check(out.geo === "NEGATA:1", "posizione alla pagina esterna: " + out.geo);
    check(out.perm === "denied", "controllo del permesso della posizione: " + out.perm);
    step("permessi negati alla pagina esterna");
    check(G.permissionAllowed("geolocation", "file:///opt/onda/renderer/index.html")
      && G.permissionAllowed("geolocation", "http://localhost:9696/widget.html")
      && !G.permissionAllowed("media", "http://localhost:9696/widget.html"), "permessi del player cambiati");
    step("posizione alle pagine del player come prima");

    // sorgente locale: videocamera alla sola pagina /onda/capture del server interno, messa dal player
    const byUrl = (part) => win.webContents.mainFrame.framesInSubtree.find((f) => f.url.includes(part));
    const camOf = async (part) => { await until(async () => byUrl(part) && await byUrl(part).executeJavaScript("window.cam || ''"),
      15000, "esito della videocamera in " + part); return byUrl(part).executeJavaScript("window.cam"); };
    check(await camOf("/onda/capture?label=") === "CONCESSA", "videocamera negata alla pagina della sorgente locale");
    check((await camOf("/altra-pagina")).startsWith("NEGATA"), "videocamera a un'altra pagina del server interno");
    check(`${out.cam}`.startsWith("NEGATA"), "videocamera alla pagina esterna: " + out.cam);
    check(out.status === "BLOCCATA" && !hits["9696/onda/capture/status"], "stato della sorgente scritto dalla pagina esterna");
    check(!hits["9696/onda/capture?ostile"], "pagina della sorgente locale aperta dentro la pagina esterna");
    step("videocamera solo alla pagina della sorgente locale");

    // processo separato: una pagina esterna bloccata in un ciclo infinito non ferma il player
    check(frame().osProcessId !== win.webContents.mainFrame.osProcessId, "pagina esterna nello stesso processo del player");
    const before = await win.webContents.executeJavaScript("window.ticks");
    frame().executeJavaScript("(() => { const t = Date.now(); while (Date.now() - t < 3000) {} })()").catch(() => {});
    await sleep(2500);
    const during = await win.webContents.executeJavaScript("window.ticks");
    check(during - before >= 25, `player fermo mentre la pagina esterna è bloccata (${during - before} tic in 2,5 s)`);
    step("pagina esterna bloccata, player vivo");
    await sleep(1000);

    // la pagina esterna prova a portare via la finestra, anche con un gesto dell'utente (tocco)
    await frame().executeJavaScript(`top.location = "http://sito.test:${port}/rapito"`, true).catch(() => {});
    await sleep(1500);
    check(win.webContents.getURL().startsWith("file:"), "finestra portata via: " + win.webContents.getURL());
    check(!hits["/rapito"], "pagina rapita caricata");
    step("finestra del player non si porta via");

    // download chiesto dalla pagina esterna con un gesto: annullato
    await frame().executeJavaScript(`(() => { const a = document.createElement("a"); a.href = "/file.bin";
      a.download = "file.bin"; document.body.appendChild(a); a.click(); })()`, true);
    await until(() => downloads > 0, 10000, "download chiesto");
    check(prevented === downloads, "download non annullato");
    step("download annullato");

    // <webview> non si attacca (webviewTag è già spento: qui si controlla solo che il gestore non dia errori)
    check(G.topNavigationAllowed("file:///x/index.html") && !G.topNavigationAllowed("https://sito.example/")
      && G.topNavigationAllowed("http://localhost:5173/", "http://localhost:5173/")
      && !G.topNavigationAllowed("http://localhost:5174/", "http://localhost:5173/"), "regola della navigazione");
    step("regola della navigazione");
    console.log("DONE");
    app.exit(0);
  } catch (e) {
    console.log("FAIL " + (e && e.stack || e));
    app.exit(1);
  }
});
