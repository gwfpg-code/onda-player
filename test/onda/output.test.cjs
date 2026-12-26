// Uscite di un PC con più monitor (src/main/onda/output.ts, Onda 0.131.0), con node: sh scripts/test-hours.sh
const test = require('node:test');
const assert = require('node:assert');
const O = require(process.env.OUTPUT_MODULE);

test('numero, porta, chiave e cartella di ogni uscita', () => {
  assert.strictEqual(O.outputNumber(['electron', '.']), 1);
  assert.strictEqual(O.outputNumber(['x', '--output=3']), 3);
  assert.strictEqual(O.outputNumber(['x', '--output=9']), 1);
  assert.strictEqual(O.outputNumber(['x', '--output=abc']), 1);
  assert.strictEqual(O.filePort(1), 9696);
  assert.strictEqual(O.filePort(2), 9697);
  assert.strictEqual(O.filePort(8), 9703);
  assert.strictEqual(O.outputKey('ABCDEF123456', 1), 'ABCDEF123456');
  assert.strictEqual(O.outputKey('ABCDEF123456', 2), 'ABCDEF123456-o2');
  assert.strictEqual(O.userDataFor('/u/Onda Player', 1), '/u/Onda Player');
  assert.strictEqual(O.userDataFor('/u/Onda Player', 2), '/u/Onda Player-output-2');
  assert.strictEqual(O.deviceKeyArg(['x', '--device-key=ABCDEF123456']), 'ABCDEF123456');
  assert.strictEqual(O.deviceKeyArg(['x', '--device-key=a b']), '');
});

test('argomenti della copia e uscite chieste', () => {
  assert.deepStrictEqual(O.childArgs(['/opt/onda/onda', '--no-sandbox', '--display=1', '--output=1'], 2, 'KEY12345'),
    ['--no-sandbox', '--output=2', '--display=2', '--device-key=KEY12345']);
  assert.deepStrictEqual(O.childArgs(['electron', '/app', '--device-key=OLD'], 3, 'KEY12345'),
    ['/app', '--output=3', '--display=3', '--device-key=KEY12345']);
  assert.strictEqual(O.wantedOutputs(3, 2), 2);         // non più dei monitor collegati
  assert.strictEqual(O.wantedOutputs(undefined, 2), 1);
  assert.strictEqual(O.wantedOutputs(12, 10), 8);
  assert.strictEqual(O.wantedOutputs(2, 0), 1);
});
