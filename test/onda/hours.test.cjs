// Orari di accensione e spegnimento a mano (src/main/onda/hours.ts), con node: sh scripts/test-hours.sh
const test = require('node:test');
const assert = require('node:assert');
const { forcedOff, isOn, normalize } = require(process.env.HOURS_MODULE);

test('spento a mano: fino a until, oppure finché non lo si riaccende', () => {
  const now = new Date('2026-12-14T10:00:00Z');
  assert.strictEqual(forcedOff(null, now), false);
  assert.strictEqual(forcedOff(undefined, now), false);
  assert.strictEqual(forcedOff({ until: null }, now), true);
  assert.strictEqual(forcedOff({}, now), true);
  assert.strictEqual(forcedOff({ until: '2026-12-15T07:30:00+00:00' }, now), true);
  assert.strictEqual(forcedOff({ until: '2026-12-14T09:59:00Z' }, now), false);   // scaduto: torna l'orario
  assert.strictEqual(forcedOff({ until: 'boh' }, now), false);
});

test('normalize toglie i campi in più ma gli orari restano', () => {
  const h = normalize({ timezone: 'Europe/Rome', week: Array(7).fill({ on: '08:00', off: '20:00' }),
    forced_off: { until: null } });
  assert.ok(h && !('forced_off' in h));
  assert.strictEqual(isOn(h, new Date('2026-12-14T10:00:00Z')), true);      // lunedì 11:00 a Roma
  assert.strictEqual(isOn(h, new Date('2026-12-14T21:00:00Z')), false);
});

test('identifica: nome e sede (con i caratteri HTML neutralizzati), monitor e durata', () => {
  const { identifyHtml, identifySeconds } = require(process.env.IDENTIFY_MODULE);
  const one = identifyHtml({ name: 'Vetrina <b>1</b>', site: "Milano & d'Annunzio" }, 0, false);
  assert.ok(one.includes('Vetrina &lt;b&gt;1&lt;/b&gt;') && one.includes('Milano &amp; d&#39;Annunzio'));
  assert.ok(!one.includes('monitor'));
  assert.ok(identifyHtml({ name: 'Cassa', site: 'Roma' }, 1, true).includes('Roma · monitor 2'));
  assert.strictEqual(identifySeconds({}), 30);
  assert.strictEqual(identifySeconds({ seconds: 1 }), 5);
  assert.strictEqual(identifySeconds({ seconds: 9999 }), 120);
});
