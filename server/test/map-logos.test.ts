// Mappa: cosa esce verso il servizio e cosa resta conservato. Loghi dal sito: scelta delle immagini e indirizzi vietati.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_map_'));
process.env.APP_DATA_DIR = dir;
const asked: string[] = [];
const fake = http.createServer((req, res) => {
  const q = new URL(req.url!, 'http://localhost').searchParams;
  asked.push(req.url!);
  const hit = (lat: string, prov: string, house_number?: string) => ({ lat, lon: '10.5', address: { 'ISO3166-2-lvl6': `IT-${prov}`, house_number } });
  res.setHeader('Content-Type', 'application/json');
  if (q.get('city') === 'GUASTO') { res.statusCode = 503; res.end('[]'); return; }
  res.end(JSON.stringify(q.get('street')?.startsWith('VIA ROMA') ? [hit('45.1', 'MN', /^VIA ROMA (99|10.+)$/.test(q.get('street')!) ? undefined : '10')] : q.get('street') || q.get('city') === 'NESSUNO' ? [] : [hit('41.0', 'RM'), hit('45.2', 'MN')]));
});
await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
process.env.WATTLY_GEOCODER_URL = `http://127.0.0.1:${(fake.address() as AddressInfo).port}/search`;
const { sqlite } = await import('../src/db/connection.js');
const { locate, mainNumber, placeOf } = await import('../src/services/geocoding.js');
const { saveSettings } = await import('../src/services/settings.js');
const { findSiteLogos, isPublicAddress, logoCandidates, siteUrl } = await import('../src/services/site-logos.js');

before(async () => { await (await import('../src/db/init.js')).initDatabase(); });
after(() => { fake.close(); sqlite.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('dall\'indirizzo si tolgono interni, scale e presso', () => {
  assert.deepEqual(placeOf('VIA ROMA 10 (scala B, ROSSI), 46100 MANTOVA (MN)'), { street: 'VIA ROMA 10', postalcode: '46100', city: 'MANTOVA', prov: 'MN' });
  assert.equal(placeOf('VIA SCALA 3 INT. 4, MANTOVA (MN)')?.street, 'VIA SCALA 3');
  assert.equal(placeOf('VIA ROMA 1 C/O STUDIO BIANCHI, MANTOVA')?.street, 'VIA ROMA 1');
  assert.deepEqual(placeOf('46100 MANTOVA (MN)'), { street: '', postalcode: '46100', city: 'MANTOVA', prov: 'MN' });
  assert.equal(placeOf('VIA ROMA 10'), null);
  assert.equal(placeOf(''), null);
});
test('numero principale dei civici doppi', () => {
  for (const [a, b] of [['VIA X 345/7', 'VIA X 345'], ['VIA X 345 7', 'VIA X 345'], ['VIA X 35/001', 'VIA X 35'], ['VIA X 24/C', 'VIA X 24'], ['VIA X 80E', 'VIA X 80'], ['VIA X 6 bis', 'VIA X 6'], ['VIA X 55', 'VIA X 55'], ['VIA 4 NOVEMBRE', 'VIA 4 NOVEMBRE'], ['VIA 25 APRILE 5', 'VIA 25 APRILE 5'], ['VIA X', 'VIA X']]) assert.equal(mainNumber(a), b);
});
test('posizione: una sola richiesta per indirizzo, poi il solo comune della provincia giusta', async () => {
  assert.deepEqual(await locate('VIA ROMA 10, 46100 MANTOVA (MN)'), { lat: 45.1, lon: 10.5, precision: 'civico' });
  assert.equal(asked.length, 1);
  assert.deepEqual(await locate('Via Roma 10 (int. 2), Mantova (MN)'), { lat: 45.1, lon: 10.5, precision: 'civico' });
  assert.equal(asked.length, 1, 'già conservata');
  assert.deepEqual(await locate('VIA INVENTATA 1, MANTOVA (MN)'), { lat: 45.2, lon: 10.5, precision: 'comune' });
  assert.equal((await locate('VIA ROMA 99, MANTOVA (MN)'))?.precision, 'via', 'numero non trovato');
  assert.equal((await locate('VIA ROMA 12, MANTOVA (MN)'))?.precision, 'via', 'trovato un altro numero');
  const before = asked.length;
  assert.equal((await locate('VIA ROMA 10/7, MANTOVA (MN)'))?.precision, 'civico', 'civico doppio: vale il numero principale');
  assert.equal(asked.length, before + 2);
  assert.equal((await locate('VIA ROMA 12/10, MANTOVA (MN)'))?.precision, 'via', 'il secondo numero non conta');
  assert.equal(await locate('VIA INVENTATA 1, NESSUNO (MN)'), null);
  const n = asked.length;
  assert.equal(await locate('VIA INVENTATA 1, NESSUNO (MN)'), null);
  assert.equal(asked.length, n, 'non trovato: non si richiede subito');
});
test('posizioni di prima senza precisione: si cercano di nuovo e, se non si trovano più, restano', async () => {
  sqlite.exec("UPDATE address_positions SET precision = NULL WHERE address_key LIKE 'VIA ROMA 10|%'; INSERT INTO address_positions VALUES ('VIA PERSA 1|MANTOVA|MN', 45.3, 10.6, '2026-12-01', NULL)");
  assert.equal((await locate('VIA ROMA 10, MANTOVA (MN)'))?.precision, 'civico');
  const n = asked.length;
  assert.deepEqual(await locate('VIA PERSA 1, MANTOVA (MN)'), { lat: 45.3, lon: 10.6, precision: 'via' });
  assert.equal(asked.length, n + 1, 'una sola richiesta: il comune non serve');
});
test('servizio fermo o mappa spenta: errore chiaro, nulla di conservato e nessuna richiesta', async () => {
  await assert.rejects(locate('VIA X 1, GUASTO (MN)'), { status: 502 });
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM address_positions WHERE address_key LIKE '%GUASTO%'").get()!.n, 0);
  const n = asked.length;
  saveSettings({ mapsEnabled: false });
  await assert.rejects(locate('VIA ROMA 10, MANTOVA (MN)'), { status: 403 });
  saveSettings({ mapsEnabled: true });
  assert.equal(asked.length, n);
});
test('siti ammessi: solo HTTPS con un nome pubblico', async () => {
  for (const bad of ['http://www.example.com', 'https://127.0.0.1', 'https://[::1]/', 'https://localhost', 'https://a:b@www.example.com', 'https://www.example.com:8443', 'ftp://example.com']) assert.equal(siteUrl(bad), null, bad);
  assert.equal(siteUrl('/logo.svg', 'https://www.example.com/it/')?.href, 'https://www.example.com/logo.svg');
  for (const ip of ['10.0.0.1', '127.0.0.1', '192.168.1.5', '172.20.0.1', '169.254.169.254', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '2002:a00:1::']) assert.equal(isPublicAddress(ip), false, ip);
  for (const ip of ['93.184.215.14', '2606:2800:21f::1']) assert.equal(isPublicAddress(ip), true, ip);
  await assert.rejects(findSiteLogos('192.168.1.1'), { status: 400 });
});
test('immagini proposte: prima il logo dichiarato, poi quelle che si chiamano logo, infine le icone', () => {
  const html = `<link rel="icon" href="/favicon.ico"><link rel="apple-touch-icon" href="/touch.png">
    <img src="/foto.jpg" alt="Famiglia"><img class="site-logo" data-src="/img/alfa.svg" src="data:image/gif;base64,AA" alt="Alfa">
    <img src='https://cdn.example.net/logo-partner.png'><img src="http://www.example.com/logo-vecchio.png">
    <script type="application/ld+json">{"logo":{"@type":"ImageObject","url":"https:\\/\\/www.example.com\\/ld.png"}}</script>`;
  assert.deepEqual(logoCandidates(html, 'https://www.example.com/'), ['https://www.example.com/ld.png', 'https://www.example.com/img/alfa.svg', 'https://cdn.example.net/logo-partner.png', 'https://www.example.com/touch.png', 'https://www.example.com/favicon.ico']);
});
