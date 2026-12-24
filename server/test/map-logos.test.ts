// Mappa: cosa esce verso il servizio e cosa resta conservato. Loghi dal sito: scelta delle immagini e indirizzi vietati.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import vm from 'node:vm';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_map_'));
process.env.APP_DATA_DIR = dir;
const asked: string[] = [];
/** Eseguita mentre il servizio sta rispondendo: ciò che fa un altro utente nell'attesa. */
let meanwhile: (() => void) | null = null;
const fake = http.createServer((req, res) => {
  const q = new URL(req.url!, 'http://localhost').searchParams;
  asked.push(req.url!);
  meanwhile?.();
  meanwhile = null;
  const hit = (lat: string, prov: string, house_number?: string) => ({ lat, lon: '10.5', address: { 'ISO3166-2-lvl6': `IT-${prov}`, house_number } });
  res.setHeader('Content-Type', 'application/json');
  if (q.get('city') === 'PEGGIORA') { res.end(JSON.stringify(q.get('street') ? [hit('45.9', 'MN')] : [hit('45.8', 'MN')])); return; }
  if (q.get('street') === 'VIA DOPPIA 5' || q.get('q') === 'VIA DOPPIA') {
    const place = (lat: string, city: string, prov: string, house_number?: string, more = {}) => ({ lat, lon: '10.7', address: { road: 'Via Doppia', village: city, postcode: '46100', 'ISO3166-2-lvl6': `IT-${prov}`, house_number, ...more } });
    // Frazione con il suo comune, comune sconosciuto, provincia diversa
    res.end(JSON.stringify([place('45.5', 'Mantova', 'MN', '5'), place('45.6', 'Frazione Inventata', 'MN', undefined, { municipality: 'Suzzara' }), place('45.7', 'Comune Inventato', 'MN'), place('41.9', 'Roma', 'RM')]));
    return;
  }
  if (q.get('city') === 'GUASTO') { res.statusCode = 503; res.end('[]'); return; }
  res.end(JSON.stringify(q.get('street')?.startsWith('VIA ROMA') ? [hit('45.1', 'MN', /^VIA ROMA (99|10.+)$/.test(q.get('street')!) ? undefined : '10')] : q.get('street') || q.get('city') === 'NESSUNO' ? [] : [hit('41.0', 'RM'), hit('45.2', 'MN')]));
});
await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
process.env.WATTLY_GEOCODER_URL = `http://127.0.0.1:${(fake.address() as AddressInfo).port}/search`;
const { sqlite } = await import('../src/db/connection.js');
const { locate, mainNumber, needsQuickUpdate, placeByHand, placeKey, placeOf, publicStreet, suggest } = await import('../src/services/clients/geocoding.js');
const { formatAddress } = await import('../src/services/clients/address.js');
const { logoType } = await import('../src/services/suppliers/supplier-logos.js');
const { getComuniList } = await import('../../shared/src/comuni-belfiore.js');
const { saveSettings } = await import('../src/services/system/settings.js');
const { findSiteLogos, isPublicAddress, logoCandidates, siteUrl } = await import('../src/services/suppliers/site-logos.js');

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
test('senza comune: civici, interni e nomi dopo una virgola non diventano un comune e non escono', async () => {
  const n = asked.length;
  const noTown = { cap: null, comune: null, provincia: null };
  for (const a of [
    formatAddress({ via: 'VIA ROMA, 5', civico: null, ...noTown }),
    formatAddress({ via: 'VIA ROMA', civico: '5', scalaInterno: 'scala B, ROSSI', ...noTown }),
    formatAddress({ via: 'VIA ROMA', civico: '5', scalaInterno: 'scala B, ROSSI', ...noTown, provincia: 'MN' }),
    formatAddress({ via: 'VIA ROMA, 5', civico: null, scalaInterno: 'AB', ...noTown }),
    'VIA ROMA, 5/A', 'VIA ROMA, SNC (ROSSI)', 'VIA ROMA 5, C/O ROSSI', 'VIA ROMA 5, PRESSO ROSSI', 'VIA ROMA 5, SCALA B', 'VIA ROMA 5, INTERNO B', 'VIA ROMA 5, 46100 MANTOVA (scala B)', 'VIA ROMA 5 (B, ROSSI (MN))'
  ]) {
    assert.equal(placeOf(a), null, a);
    await assert.rejects(locate(a), { status: 400 }, a);
  }
  assert.equal(asked.length, n, 'nessuna richiesta');
});
test('senza comune, un nome nella via dopo una virgola non passa per comune', async () => {
  const n = asked.length;
  const noTown = { cap: null, comune: null, provincia: null };
  for (const a of [
    formatAddress({ via: 'VIA ROMA 5, ROSSI', civico: null, ...noTown }),
    formatAddress({ via: 'VIA ROMA, ROSSI', civico: '5', ...noTown, comune: '  ' }),
    // Un cognome che è anche il nome di un comune resta un cognome
    formatAddress({ via: 'VIA ROMA 5,\nMONTI', civico: null, ...noTown }),
    formatAddress({ via: 'VIA ROMA 5, ROSSI', civico: null, scalaInterno: 'B', ...noTown, provincia: 'MN' }),
    formatAddress({ via: 'VIA ROMA 5, ROSSI', civico: null, ...noTown, cap: '4610' })
  ]) {
    assert.equal(placeOf(a), null, a);
    await assert.rejects(locate(a), { status: 400 }, a);
  }
  assert.equal(asked.length, n, 'nessuna richiesta');
  // Con il comune nel suo campo, anche sconosciuto (frazione), resta tutto com'era
  const hamlet = formatAddress({ via: 'VIA ROMA, 5', civico: null, ...noTown, comune: 'FRAZIONE INVENTATA' });
  assert.equal(hamlet, 'VIA ROMA, 5, FRAZIONE INVENTATA');
  assert.equal(placeKey(placeOf(hamlet)!), 'VIA ROMA 5|FRAZIONE INVENTATA|');
});
test('CAP scritto male: si cerca senza, con la stessa chiave dell\'indirizzo giusto', () => {
  const good = placeOf('VIA ROMA 10, 46100 MANTOVA (MN)')!;
  for (const cap of ['4610', '461000', '46 100', '4610O', 'I-46100', '100']) {
    for (const prov of [' (MN)', '']) {
      const p = placeOf(`VIA ROMA 10, ${cap} MANTOVA${prov}`);
      assert.deepEqual(p, { ...good, postalcode: '', prov: prov && 'MN' }, cap);
    }
  }
  assert.equal(placeKey(placeOf('VIA ROMA 10, 4610 MANTOVA (MN)')!), placeKey(good));
  assert.equal(placeOf('VIA ROMA 10, 4610'), null);
  assert.equal(placeOf('VIA ROMA, 5 ROSSI'), null, 'un civico non è un CAP');
});
test('comuni veri: tutti riconosciuti, con la stessa chiave di sempre', () => {
  for (const { nome, prov } of getComuniList()) {
    for (const [cap, provincia] of [['46100', prov], [null, prov], [null, null]]) {
      const p = placeOf(formatAddress({ via: 'Via Roma', civico: '1', scalaInterno: 'scala B, ROSSI', cap, comune: nome, provincia }));
      assert.deepEqual(p, { street: 'Via Roma 1', postalcode: cap ?? '', city: nome, prov: provincia ?? '' }, nome);
    }
  }
  assert.equal(placeKey(placeOf('Via Roma 1 (scala B), 46100 Mantova (MN)')!), 'VIA ROMA 1|MANTOVA|MN');
  assert.equal(placeKey(placeOf("VIA PO 3, 42100 REGGIO NELL'EMILIA (RE)")!), 'VIA PO 3|REGGIO NELL EMILIA|RE');
  assert.equal(placeOf('VIA PO 3, 46034 BORGO VIRGILIO (EX VIRGILIO) (MN)')?.city, 'BORGO VIRGILIO (EX VIRGILIO)');
});
test('i nomi scritti nella via non escono; numeri, località e chiavi conservate restano', async () => {
  for (const [a, b] of [
    ['VIA ROMA 5, ROSSI', 'VIA ROMA 5'], ['VIA ROMA 5, ROSSI MARIO, CASCINA BELLA', 'VIA ROMA 5 CASCINA BELLA'], ['ROSSI MARIO, VIA ROMA 5', 'VIA ROMA 5'], ['VIA ROMA 5 - ROSSI', 'VIA ROMA 5'],
    ['VIA ROMA, 5', 'VIA ROMA 5'], ['VIA ROMA, 5/B', 'VIA ROMA 5/B'], ['VIA ROMA, 5 BIS', 'VIA ROMA 5 BIS'], ['VIA ROMA 10/7', 'VIA ROMA 10/7'], ['VIA SCALA 3 INT. 4', 'VIA SCALA 3'], ['VIA ROMA 5 C/O ROSSI', 'VIA ROMA 5'],
    ['LOC. MONTE, 3', 'LOC. MONTE 3'], ['VIA 4 NOVEMBRE 10', 'VIA 4 NOVEMBRE 10'], ["VIA DELL'ARTE 2", "VIA DELL'ARTE 2"], ['SAN MARTINO 8', 'SAN MARTINO 8'], ['', '']
  ]) assert.equal(publicStreet(a), b, a);
  assert.equal(placeKey(placeOf('VIA ROMA 5, ROSSI, MANTOVA (MN)')!), 'VIA ROMA 5 ROSSI|MANTOVA|MN', 'la chiave non cambia');
  const n = asked.length;
  await locate('VIA NUOVA 5, ROSSI, MANTOVA (MN)');
  await suggest({ via: 'VIA NUOVA, ROSSI', civico: '5 C/O ROSSI', cap: '', comune: 'MANTOVA', provincia: 'MN' });
  assert.ok(asked.length > n && !asked.slice(n).some((u) => /ROSSI/i.test(u)), asked.slice(n).join(' '));
  asked.length = 0;
});
test('numero principale dei civici doppi', () => {
  for (const [a, b] of [['VIA X 345/7', 'VIA X 345'], ['VIA X 345 7', 'VIA X 345'], ['VIA X 35/001', 'VIA X 35'], ['VIA X 24/C', 'VIA X 24'], ['VIA X 80E', 'VIA X 80'], ['VIA X 6 bis', 'VIA X 6'], ['VIA X 55', 'VIA X 55'], ['VIA 4 NOVEMBRE', 'VIA 4 NOVEMBRE'], ['VIA 25 APRILE 5', 'VIA 25 APRILE 5'], ['VIA X', 'VIA X']]) assert.equal(mainNumber(a), b);
});
test('posizione: una sola richiesta per indirizzo, poi il solo comune della provincia giusta', async () => {
  assert.deepEqual(await locate('VIA ROMA 10, 46100 MANTOVA (MN)'), { lat: 45.1, lon: 10.5, precision: 'civico', source: 'servizio' });
  assert.equal(asked.length, 1);
  assert.deepEqual(await locate('Via Roma 10 (int. 2), Mantova (MN)'), { lat: 45.1, lon: 10.5, precision: 'civico', source: 'servizio' });
  assert.equal(asked.length, 1, 'già conservata');
  assert.deepEqual(await locate('VIA INVENTATA 1, MANTOVA (MN)'), { lat: 45.2, lon: 10.5, precision: 'comune', source: 'servizio' });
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
  sqlite.exec("UPDATE address_positions SET precision = NULL WHERE address_key LIKE 'VIA ROMA 10|%'; INSERT INTO address_positions (address_key, lat, lon, updated_at) VALUES ('VIA PERSA 1|MANTOVA|MN', 45.3, 10.6, '2026-12-01')");
  assert.equal((await locate('VIA ROMA 10, MANTOVA (MN)'))?.precision, 'civico');
  const n = asked.length;
  assert.deepEqual(await locate('VIA PERSA 1, MANTOVA (MN)'), { lat: 45.3, lon: 10.6, precision: 'via', source: 'servizio' });
  assert.equal(asked.length, n + 1, 'una sola richiesta: il comune non serve');
});
test('aggiornamento veloce: salta i civici validati e i non esatti cercati da poco', async () => {
  const quick = (a: string) => needsQuickUpdate(placeOf(a)!);
  assert.equal(quick('VIA ROMA 10, MANTOVA (MN)'), false, 'civico');
  assert.equal(quick('VIA MAI CERCATA 1, MANTOVA (MN)'), true);
  assert.equal(quick('VIA ROMA 99, MANTOVA (MN)'), false, 'solo la via, cercata adesso');
  sqlite.exec("UPDATE address_positions SET updated_at = '2026-01-01' WHERE address_key LIKE 'VIA ROMA %'");
  assert.equal(quick('VIA ROMA 99, MANTOVA (MN)'), true, 'solo la via, ferma da oltre un mese');
  assert.equal(quick('VIA ROMA 10, MANTOVA (MN)'), false, 'il civico resta valido');
});
test('aggiornamento completo: richiede anche i trovati, ma un risultato peggiore non cancella quello di prima', async () => {
  const n = asked.length;
  assert.equal((await locate('VIA ROMA 10, MANTOVA (MN)', { refresh: true }))?.precision, 'civico');
  assert.equal(asked.length, n + 1);
  sqlite.exec("INSERT INTO address_positions (address_key, lat, lon, precision, updated_at) VALUES ('VIA X 1|PEGGIORA|MN', 45.4, 10.6, 'civico', '2026-01-01')");
  assert.deepEqual(await locate('VIA X 1, PEGGIORA (MN)', { refresh: true }), { lat: 45.4, lon: 10.6, precision: 'civico', source: 'servizio' });
  assert.notEqual(sqlite.prepare("SELECT updated_at AS u FROM address_positions WHERE address_key = 'VIA X 1|PEGGIORA|MN'").get()!.u, '2026-01-01');
});
test('punto a mano: nessuna ricerca lo cambia, e si può tornare a quello del servizio', async () => {
  const a = 'VIA ROMA 99, MANTOVA (MN)';
  const mine = { lat: 45.123, lon: 10.456, precision: 'civico', source: 'manuale' };
  assert.deepEqual(placeByHand(a, 45.123, 10.456), mine);
  const n = asked.length;
  assert.deepEqual(await locate(a, { refresh: true }), mine);
  assert.equal(asked.length, n, 'nessuna richiesta');
  assert.equal(needsQuickUpdate(placeOf(a)!), false);
  assert.throws(() => placeByHand(a, 51.5, 0), { status: 400 });
  assert.deepEqual(await locate(a, { dropManual: true }), { lat: 45.1, lon: 10.5, precision: 'via', source: 'servizio' });
});
test('togliere il punto a mano: uno nuovo messo durante la ricerca resta', async () => {
  const a = 'VIA ROMA 99, MANTOVA (MN)';
  const other = { lat: 45.222, lon: 10.333, precision: 'civico', source: 'manuale' };
  placeByHand(a, 45.123, 10.456);
  meanwhile = () => { placeByHand(a, 45.222, 10.333); };
  assert.deepEqual(await locate(a, { dropManual: true }), other);
  assert.deepEqual(await locate(a), other, 'conservato il punto nuovo');
  assert.equal((await locate(a, { dropManual: true }))?.source, 'servizio');
  meanwhile = () => { placeByHand(a, 45.222, 10.333); };
  assert.deepEqual(await locate(a, { dropManual: true }), other, 'anche se prima non c\'era un punto a mano');
  assert.equal((await locate(a, { dropManual: true }))?.source, 'servizio');
});
test('proposte: una richiesta, comune ufficiale, civico scritto tenuto, posizioni conservate', async () => {
  const q = { via: 'VIA DOPPIA', civico: '5', cap: '', comune: 'MANTOVA', provincia: 'MN' };
  const n = asked.length;
  assert.deepEqual(await suggest(q), [
    { via: 'VIA DOPPIA', civico: '5', cap: '46100', comune: 'MANTOVA', provincia: 'MN', precision: 'civico' },
    { via: 'VIA DOPPIA', civico: '5', cap: '46100', comune: 'SUZZARA', provincia: 'MN', precision: 'via' }
  ]);
  assert.equal(asked.length, n + 1);
  assert.deepEqual(await locate('VIA DOPPIA 5, 46100 MANTOVA (MN)'), { lat: 45.5, lon: 10.7, precision: 'civico', source: 'servizio' });
  assert.equal(asked.length, n + 1, 'la posizione scelta non si richiede');
  assert.deepEqual((await suggest({ ...q, civico: '', comune: '', provincia: '' })).map((s) => `${s.civico}|${s.comune}`), ['5|MANTOVA', '|SUZZARA', '|ROMA']);
  await assert.rejects(suggest({ ...q, via: 'V' }), { status: 400 });
});
test('servizio fermo o mappa spenta: errore chiaro, nulla di conservato e nessuna richiesta', async () => {
  await assert.rejects(locate('VIA X 1, GUASTO (MN)'), { status: 502 });
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM address_positions WHERE address_key LIKE '%GUASTO%'").get()!.n, 0);
  const n = asked.length;
  saveSettings({ mapsEnabled: false });
  await assert.rejects(locate('VIA ROMA 10, MANTOVA (MN)'), { status: 403 });
  await assert.rejects(suggest({ via: 'VIA ROMA', civico: '', cap: '', comune: '', provincia: '' }), { status: 403 });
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
test('tipo del logo: commenti prima di <svg> accettati, e molti commenti non bloccano il server', () => {
  const type = (s: string) => logoType(Buffer.from(s));
  for (const ok of ['<svg xmlns="x"></svg>', '<?xml version="1.0"?>\n<!-- a -->\n<!-- b --><!DOCTYPE svg PUBLIC "x">\n<svg></svg>', '<!-- <svg> --> <!----><svg></svg>', '\ufeff  <!-- a --><svg></svg>']) assert.equal(type(ok), 'image/svg+xml', ok);
  for (const bad of ['<!-- a --><html><svg></svg></html>', '<!-- <svg></svg>     ', '<html></html>', '<svgx></svgx>']) assert.equal(type(bad), null, bad);
  // Con un tempo esponenziale non finirebbe mai: il limite largo non dipende dalla velocità del PC
  const many = '<!---->'.repeat(280);
  const probe = vm.runInThisContext('(f) => { globalThis.logoProbe = f; }') as (f: () => unknown) => void;
  probe(() => [type(many), type(`${many}<svg></svg>`)]);
  assert.deepEqual(vm.runInThisContext('logoProbe()', { timeout: 20_000 }), [null, 'image/svg+xml']);
});
