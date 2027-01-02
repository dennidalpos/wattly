import { test } from 'node:test';
import assert from 'node:assert/strict';
import { searchComuni } from '../../shared/src/comuni-belfiore.js';

test('comuni: il nome scritto per intero viene prima di quelli che iniziano uguale', () => {
  for (const name of ['ROMA', 'BRA', 'ALBA', 'RHO']) assert.equal(searchComuni(name, 12)[0]?.nome.toUpperCase(), name);
  assert.ok(searchComuni('ROMA', 12).length === 12);
  assert.deepEqual(searchComuni('', 12), []);
});
