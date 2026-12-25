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
  assert.ok(!G.permissionAllowed("media", "file:///opt/onda/renderer/index.html"));
  assert.ok(!G.permissionAllowed("notifications", "https://sito.example/"));
  assert.ok(!G.permissionAllowed("geolocation", ""));
});

test("la finestra resta sul player", () => {
  assert.ok(G.topNavigationAllowed("file:///opt/onda/renderer/index.html", ""));
  assert.ok(!G.topNavigationAllowed("https://sito.example/rapito", ""));
  assert.ok(!G.topNavigationAllowed("http://localhost:9696/", ""));
  assert.ok(G.topNavigationAllowed("http://localhost:5173/#/x", "http://localhost:5173/"));
  assert.ok(!G.topNavigationAllowed("not a url", "http://localhost:5173/"));
});
