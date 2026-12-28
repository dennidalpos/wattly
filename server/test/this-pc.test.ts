// Prima password: chi è sullo stesso PC dove gira Wattly e chi no. Le richieste vere sono in tests/first_setup_e2e.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';
import { isOwnAddress, isOwnConnection, isOwnHost, isThisPc } from '../src/middleware/this-pc.js';

const OWN = ['127.0.0.1', '::1', '192.168.1.10', '2001:db8::10', 'fe80::1111'];

test('indirizzo: quelli interni e quelli delle schede di questo PC, comunque siano scritti', () => {
  for (const a of ['127.0.0.1', '127.5.6.7', '::1', '0:0:0:0:0:0:0:1', '::ffff:127.0.0.1', '::ffff:7f00:1', '192.168.1.10', '::ffff:192.168.1.10', '2001:db8::10', '2001:DB8:0::10']) assert.equal(isOwnAddress(a, OWN), true, a);
  for (const a of [undefined, '', 'localhost', '192.168.1.11', '192.168.1.1', '::ffff:192.168.1.11', '2001:db8::11', '10.0.0.1', '0.0.0.0', '::', '128.0.0.1', '::ffff:128.0.0.1', 'fe80::1111', '127.0.0.1%1', '127.0.0.1, 192.168.1.11']) assert.equal(isOwnAddress(a, OWN), false, String(a));
});

test('indirizzo fe80: può averlo anche un PC su un\'altra scheda, vale solo se è lo stesso ai due capi', () => {
  assert.equal(isOwnConnection('fe80::1111%5', 'fe80::1111%5', OWN), true);
  assert.equal(isOwnConnection('fe80::1111%7', 'fe80::2222%7', OWN), false, 'stesso indirizzo di una scheda, ma arriva da un\'altra');
  assert.equal(isOwnConnection('fe80::1111%7', 'fe80::1111%5', OWN), false);
  assert.equal(isOwnConnection('fe80::1111', 'fe80::1111', OWN), false, 'senza la scheda non si può dire');
  assert.equal(isOwnConnection('192.168.1.11', '192.168.1.10', OWN), false);
  assert.equal(isOwnConnection(undefined, undefined, OWN), false, 'connessione già chiusa');
});

test('nome chiesto dal browser: localhost, il nome del PC o un suo indirizzo', () => {
  for (const h of ['localhost', 'localhost:3000', 'LOCALHOST:3000', '127.0.0.1:3000', '[::1]:3000', '192.168.1.10:3000', '[2001:db8::10]', 'PC-UFFICIO:3000', 'pc-ufficio']) assert.equal(isOwnHost(h, OWN, 'PC-Ufficio'), true, h);
  for (const h of [undefined, '', ':3000', 'sito.example.com', 'sito.example.com:3000', 'localhost.example.com', 'x.localhost:3000', '127.0.0.1.example.com', '192.168.1.11:3000', 'admin@localhost', 'localhost/x', 'localhost:3000:1', '::1', 'pc-ufficio.example.com']) assert.equal(isOwnHost(h, OWN, 'PC-Ufficio'), false, String(h));
  assert.equal(isOwnHost('', OWN, ''), false);
});

const ask = (headers: Record<string, string>, socket: { remoteAddress?: string; localAddress?: string; encrypted?: boolean } = {}) =>
  isThisPc({ headers: { host: 'localhost:3000', ...headers }, socket: { remoteAddress: '127.0.0.1', localAddress: '127.0.0.1', ...socket } }, OWN, 'PC-Ufficio');

test('richiesta: la connessione decide, le intestazioni possono solo togliere', () => {
  assert.equal(ask({}), true);
  assert.equal(ask({}, { remoteAddress: '192.168.1.10' }), true, 'questo PC con il suo indirizzo di rete');
  assert.equal(ask({}, { remoteAddress: '192.168.1.11' }), false, 'un altro PC che chiede localhost');
  assert.equal(ask({ 'x-forwarded-for': '127.0.0.1' }, { remoteAddress: '192.168.1.11' }), false, 'un altro PC che si dichiara questo');
});

test('richiesta passata da un proxy: rifiutata anche se arriva da questo PC', () => {
  for (const h of ['x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-forwarded', 'forwarded', 'via', 'x-real-ip', 'x-client-ip', 'x-cluster-client-ip', 'true-client-ip', 'cf-connecting-ip', 'cf-ray', 'x-original-host', 'x-arr-log-id']) assert.equal(ask({ [h]: '127.0.0.1' }), false, h);
  assert.equal(ask({ 'x-forwarded-for': '' }), false, 'anche vuota');
});

test('richiesta partita da un altro sito aperto in questo PC: rifiutata', () => {
  assert.equal(ask({ origin: 'http://localhost:3000', 'sec-fetch-site': 'same-origin' }), true);
  for (const origin of ['http://sito.example.com', 'null', '', 'http://localhost:5000', 'https://localhost:3000', 'http://127.0.0.1:3000']) assert.equal(ask({ origin }), false, origin);
  for (const site of ['cross-site', 'same-site', 'none']) assert.equal(ask({ 'sec-fetch-site': site }), false, site);
  assert.equal(ask({ host: 'sito.example.com:3000', origin: 'http://sito.example.com:3000', 'sec-fetch-site': 'same-origin' }), false, 'nome di un altro sito che punta a questo PC');
  assert.equal(ask({ origin: 'https://localhost:3000' }, { encrypted: true }), true, 'con il certificato');
  assert.equal(ask({ origin: 'http://localhost:3000' }, { encrypted: true }), false);
});
