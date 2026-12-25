// Nome del partner (src/main/onda/brand.ts), con node: sh scripts/test-hours.sh
const test = require('node:test');
const assert = require('node:assert');
const { cleanBrand } = require(process.env.BRAND_MODULE);

test('marchio del partner: testo breve, senza caratteri di controllo, Onda Console di serie', () => {
  assert.deepStrictEqual(cleanBrand({ name: 'Rossi Signage', console: 'Rossi Console' }),
    { name: 'Rossi Signage', console: 'Rossi Console' });
  assert.deepStrictEqual(cleanBrand({ name: ' Rossi\u0007 ' }), { name: 'Rossi', console: 'Onda Console' });
  assert.strictEqual(cleanBrand({ name: '' }), null);
  assert.strictEqual(cleanBrand(null), null);
  assert.strictEqual(cleanBrand({ name: 42 }), null);
  assert.strictEqual(cleanBrand({ name: 'x'.repeat(100) }).name.length, 60);
});
