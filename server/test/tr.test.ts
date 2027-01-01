// Testi dell'interfaccia: `tr` riempie i segnaposto {{nome}}.
import assert from 'node:assert/strict';
import test from 'node:test';
import { tr } from '../../web/src/i18n/index.js';

test('tr riempie i segnaposto e lascia il resto com\'è', () => {
  assert.equal(tr('Cliente non trovato'), 'Cliente non trovato');
  assert.equal(tr('{{n}} voci di {{ name }}', { n: 0, name: 'ROSSI' }), '0 voci di ROSSI');
  assert.equal(tr('[{{a}}{{b}}]', { a: undefined, b: null }), '[]');
  assert.equal(tr('{{a}} e {{b}}', { a: '$& $1 <b>"', b: '{{a}}' }), '$& $1 <b>" e {{a}}');
  assert.equal(tr('Manca {{altro}}', { n: 1 }), 'Manca {{altro}}');
  assert.equal(tr(undefined as unknown as string), '');
});
