// Decisioni di src/main/onda/webguard.ts senza Electron (scripts/test-hours.sh, con electron finto).
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const G = require(process.env.WEBGUARD_MODULE);

test("richieste delle pagine esterne", () => {
  assert.strictEqual(G.verdict("file:///opt/onda/index.html", "http://localhost:9696/info"), null);
  assert.strictEqual(G.verdict("http://localhost:9696/w.html", "http://192.168.1.1/"), null);
  assert.match(G.verdict("https://sito.example/", "http://localhost:9696/info"), /server interno/);
  assert.match(G.verdict("https://sito.example/", "http://127.0.0.5:8080/"), /server interno/);
  assert.match(G.verdict("https://sito.example/", "http://192.168.1.20:9710/"), /rete della sede/);
  assert.strictEqual(G.verdict("http://192.168.1.20:9710/sala", "http://192.168.1.21/"), null);
  assert.strictEqual(G.verdict("https://sito.example/", "https://cdn.example/x.js"), null);
});

test("permessi: la posizione solo alle pagine del player", () => {
  assert.ok(G.permissionAllowed("geolocation", "file:///opt/onda/renderer/index.html"));
  assert.ok(G.permissionAllowed("geolocation", "http://localhost:9696/layout/1"));
  assert.ok(!G.permissionAllowed("geolocation", "https://sito.example/"));
  // sorgente locale (secondo giro del 26 dicembre 2026): la videocamera solo alla sua pagina del server interno
  assert.ok(G.permissionAllowed("media", "http://127.0.0.1:9696/onda/capture?label=USB&audio=0"));
  assert.ok(!G.permissionAllowed("media", "http://127.0.0.1:9696/layout/1"));
  assert.ok(!G.permissionAllowed("media", "https://sito.example/onda/capture"));
  assert.ok(!G.permissionAllowed("media", "http://127.0.0.1:9712/onda/capture"));     // porta di un'altra uscita
  assert.ok(!G.permissionAllowed("media", "file:///opt/onda/renderer/index.html"));
  assert.ok(!G.permissionAllowed("notifications", "https://sito.example/"));
  assert.ok(!G.permissionAllowed("geolocation", ""));
  assert.ok(!G.permissionAllowed("geolocation", "about:srcdoc"));
  assert.ok(!G.permissionAllowed("geolocation", "blob:https://sito.example/x"));
});

test("la finestra resta sul player", () => {
  assert.ok(G.topNavigationAllowed("file:///opt/onda/renderer/index.html", ""));
  assert.ok(!G.topNavigationAllowed("https://sito.example/rapito", ""));
  assert.ok(!G.topNavigationAllowed("http://localhost:9696/", ""));
  assert.ok(G.topNavigationAllowed("http://localhost:5173/#/x", "http://localhost:5173/"));
  assert.ok(!G.topNavigationAllowed("not a url", "http://localhost:5173/"));
});

test("frame about:, data: e blob: appartengono a chi li ha creati", () => {
  const evil = { url: "https://sito.example/", origin: "https://sito.example", parent: { url: "file:///p.html", origin: "file://", parent: null } };
  assert.strictEqual(G.frameAddress({ url: "about:srcdoc", origin: "https://sito.example", parent: evil }), "https://sito.example");
  assert.strictEqual(G.frameAddress({ url: "data:text/html,x", origin: "null", parent: evil }), "https://sito.example");
  assert.strictEqual(G.frameAddress({ url: "blob:https://sito.example/u", origin: "https://sito.example", parent: evil }), "https://sito.example");
  assert.strictEqual(G.frameAddress({ url: "file:///p.html", origin: "file://", parent: null }), "file:///");
  // connettore dati del player in un iframe con sandbox (origine opaca): resta del player
  assert.strictEqual(G.frameAddress({ url: "http://localhost:9696/dc.html", origin: "null", parent: null }), "http://localhost:9696/dc.html");
  assert.strictEqual(G.frameAddress({ url: "about:blank", origin: "null", parent: { url: "file:///p.html", origin: "file://", parent: null } }), "file:///");
  assert.match(G.verdict(G.frameAddress({ url: "about:srcdoc", origin: "https://sito.example", parent: evil }), "http://localhost:9696/info"), /server interno/);
});
