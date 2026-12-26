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
  assert.strictEqual(O.filePort(2), 9712);         // lontano dal webhook locale 9697 (sesta revisione)
  assert.strictEqual(O.filePort(8), 9718);
  assert.ok(O.isFilePort(9696) && O.isFilePort(9712) && !O.isFilePort(9697) && !O.isFilePort(9711));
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

test('librerie delle altre uscite', () => {
  assert.deepStrictEqual(O.siblingLibraries('/d/xibo_library', 3), ['/d/xibo_library-output-2', '/d/xibo_library-output-3']);
  assert.deepStrictEqual(O.siblingLibraries('/d/xibo_library-output-2/', 3), ['/d/xibo_library', '/d/xibo_library-output-3']);
  assert.deepStrictEqual(O.siblingLibraries('/d/altra'), []);
});

test('file preso dall\'altra uscita: stesso nome e stesso MD5, collegamento senza riscaricare', async () => {
  const fs = require('fs'); const os = require('os'); const path = require('path'); const crypto = require('crypto');
  const S = require(process.env.SHAREDLIB_MODULE);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'onda-lib-'));
  const lib1 = path.join(root, 'xibo_library'), lib2 = path.join(root, 'xibo_library-output-2');
  fs.mkdirSync(lib1); fs.mkdirSync(lib2);
  fs.writeFileSync(path.join(lib1, '12.mp4'), 'video di prova');
  const md5 = crypto.createHash('md5').update('video di prova').digest('hex');
  const target = path.join(lib2, '12.mp4.tmp.part');
  assert.strictEqual(await S.reuseFromSibling(lib2, '12.mp4', md5, target), true);
  assert.strictEqual(fs.readFileSync(target, 'utf-8'), 'video di prova');
  fs.rmSync(target);
  assert.strictEqual(await S.reuseFromSibling(lib2, '12.mp4', 'f'.repeat(32), target), false);   // MD5 diverso
  assert.strictEqual(fs.existsSync(target), false);
  assert.strictEqual(await S.reuseFromSibling(lib2, '13.mp4', md5, target), false);              // non c'è
  assert.strictEqual(await S.reuseFromSibling(lib2, '../xibo_library/12.mp4', md5, target), false);
  fs.rmSync(root, { recursive: true });
});
