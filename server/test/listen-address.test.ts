import assert from 'node:assert/strict';
import test from 'node:test';
import { listenMessage } from '../src/listen-address.js';

test("avvio: l'indirizzo mostrato si può aprire nel browser", () => {
  for (const host of ['0.0.0.0', '::']) {
    assert.match(listenMessage(host, 3000, false), /^\[Wattly\] In ascolto su http:\/\/localhost:3000 /);
  }
  assert.match(listenMessage('0.0.0.0', 3000, true), / https:\/\/localhost:3000 /);
  assert.equal(listenMessage('127.0.0.1', 3100, false), '[Wattly] In ascolto su http://127.0.0.1:3100');
  assert.equal(listenMessage('::1', 3000, false), '[Wattly] In ascolto su http://[::1]:3000');
});
