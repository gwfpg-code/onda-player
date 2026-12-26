// Comparse dei contenuti a tempo (src/main/onda/timedplays.ts), con node: sh scripts/test-hours.sh
const test = require('node:test');
const assert = require('node:assert');
const T = require(process.env.TIMED_MODULE);

test('comparse: controllate, al massimo MAX, tolte solo quelle mandate', () => {
  T.addTimedPlay({ zone: 't1', start: '2026-12-25T10:00:00Z', seconds: 25.4 });
  T.addTimedPlay({ zone: '', start: '2026-12-25T10:00:00Z', seconds: 5 });
  T.addTimedPlay({ zone: 't1', start: 'boh', seconds: 5 });
  T.addTimedPlay({ zone: 't1', start: '2026-12-25T10:00:00Z', seconds: 0 });
  T.addTimedPlay(null);
  const sent = T.timedReport();
  assert.deepStrictEqual(sent, [{ zone: 't1', start: '2026-12-25T10:00:00Z', seconds: 25 }]);
  T.addTimedPlay({ zone: 't2', start: '2026-12-25T10:01:00Z', seconds: 99999 });
  T.timedSent(sent);
  assert.deepStrictEqual(T.timedReport(), [{ zone: 't2', start: '2026-12-25T10:01:00Z', seconds: 3600 }]);
  for (let n = 0; n < T.MAX + 20; n++) { T.addTimedPlay({ zone: 'z' + n, start: '2026-12-25T10:00:00Z', seconds: 1 }); }
  assert.strictEqual(T.timedReport().length, T.MAX);
  assert.strictEqual(T.timedReport()[T.MAX - 1].zone, 'z' + (T.MAX + 19));
});

test('intervalli coperti (Onda 0.131.0): controllati, tolti solo quelli mandati', () => {
  T.addCoverSpan({ start: '2026-12-26T10:00:00Z', end: '2026-12-26T10:00:30Z' });
  T.addCoverSpan({ start: '2026-12-26T10:01:00Z', end: '2026-12-26T10:00:00Z' });   // fine prima dell'inizio
  T.addCoverSpan({ start: 'boh', end: '2026-12-26T10:00:00Z' });
  T.addCoverSpan(null);
  const sent = T.coverReport();
  assert.deepStrictEqual(sent, [{ start: '2026-12-26T10:00:00Z', end: '2026-12-26T10:00:30Z' }]);
  T.addCoverSpan({ start: '2026-12-26T11:00:00Z', end: '2026-12-26T11:00:05Z' });
  T.coverSent(sent);
  assert.deepStrictEqual(T.coverReport(), [{ start: '2026-12-26T11:00:00Z', end: '2026-12-26T11:00:05Z' }]);
});
