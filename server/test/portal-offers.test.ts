// Venditori con offerte attive dal Portale Offerte: solo il suo indirizzo, file finti letti a pezzi senza rete, dati di prima conservati se fallisce.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';

process.env.APP_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_offers_'));
const { sqlite } = await import('../src/db/connection.js');
const { initDatabase } = await import('../src/db/init.js');
await initDatabase();
const { checkSchema } = await import('../src/db/versions.js');
const { countOffers, downloadOffers, offerLinks, offersByVat, OFFERS_PAGE } = await import('../src/services/suppliers/portal-offers.js');
const { computeCatalogDivergences, saveCatalog, searchCatalog } = await import('../src/services/suppliers/supplier-catalog.js');
after(() => { sqlite.close(); fs.rmSync(process.env.APP_DATA_DIR!, { recursive: true, force: true }); });

const TODAY = '2027-01-01';
// Partite IVA inventate con la cifra di controllo giusta
const [ALFA, BETA] = ['01234567897', '12345678903'];
const PATH = (kind: string) => `/portaleOfferte/resources/opendata/csv/offerteML/2027_01/PO_Offerte_${kind}_MLIBERO_20270101.xml`;
interface Fake { vat?: string; code: string; kind?: string; from?: string; to?: string; site?: string; phone?: string }
const offer = (o: Fake) => `<offerta><IdentificativiOfferta><PIVA_UTENTE>${o.vat ?? ALFA}</PIVA_UTENTE><COD_OFFERTA>${o.code}</COD_OFFERTA></IdentificativiOfferta>
<DettaglioOfferta><TIPO_MERCATO>${o.kind ?? '01'}</TIPO_MERCATO><NOME_OFFERTA>Città d'esempio</NOME_OFFERTA><Contatti><TELEFONO>${o.phone ?? ''}</TELEFONO><URL_SITO_VENDITORE>${o.site ?? ''}</URL_SITO_VENDITORE></Contatti></DettaglioOfferta>
<ValiditaOfferta><DATA_INIZIO>${o.from ?? '01/12/2026_00:00:00'}</DATA_INIZIO><DATA_FINE>${o.to ?? '31/01/2027_23:59:59'}</DATA_FINE></ValiditaOfferta></offerta>`;
const file = (list: Fake[]) => `<?xml version="1.0"?><ListaOfferteMercatoLibero>${list.map(offer).join('')}</ListaOfferteMercatoLibero>`;
/** A pezzi da 7 byte: tag e lettere accentate finiscono a cavallo di due pezzi. */
async function* pieces(text: string) { const b = Buffer.from(text); for (let i = 0; i < b.length; i += 7) yield b.subarray(i, i + 7); }
const count = async (text: string) => { const m = new Map(); await countOffers(pieces(text), TODAY, m); return m; };
const page = ['E', 'G', 'D'].map((k) => `<a href="${PATH(k)}">`).join('');
const site = (files: Record<string, string>, asked: Array<[string, unknown]> = []) => async (url: string, init: RequestInit) => {
  asked.push([url, init.redirect]);
  if (url === OFFERS_PAGE) return new Response(page);
  const k = /Offerte_([EGD])_/.exec(url)![1];
  return k in files ? new Response(files[k]) : new Response('', { status: 404 });
};

test('dalla pagina si prendono solo i tre file, sempre sul Portale Offerte', () => {
  assert.deepEqual(offerLinks(page).map((l) => [l.url, l.date]), ['E', 'G', 'D'].map((k) => [`https://www.ilportaleofferte.it${PATH(k)}`, TODAY]));
  for (const bad of [`https://example.com${PATH('E')}`, `//example.com${PATH('E')}`, `https://www.ilportaleofferte.it.example.com${PATH('E')}`, `${PATH('E')}?u=x`, PATH('E').replace('offerteML', 'offerteML/..'), PATH('X')]) assert.deepEqual(offerLinks(`href="${bad}"`), [], bad);
});

test('si contano solo le offerte valide oggi, una volta sola, con sito e telefono', async () => {
  const m = await count(file([
    { code: 'A1', site: 'www.alfa.example.com', phone: ' 800 000 ' }, { code: 'A1' }, { code: 'A2', kind: '02' }, { code: 'A3', kind: '03' },
    { code: 'primo giorno', from: '01/01/2027_10:00:00' }, { code: 'ultimo giorno', to: '01/01/2027_08:00:00' }, { code: 'senza fine', to: '' },
    { code: 'finita', to: '31/12/2026_23:59:59' }, { code: 'futura', from: '02/01/2027_00:00:00' }, { code: 'tipo ignoto', kind: '09' },
    { code: 'B1', vat: BETA, site: 'javascript:alert(1)' }, { code: 'C1', vat: '11111111112' }
  ]));
  assert.deepEqual([...m], [[ALFA, { power: 4, gas: 1, dual: 1, site: 'https://www.alfa.example.com', phone: '800 000' }], [BETA, { power: 1, gas: 0, dual: 0, site: null, phone: null }]]);
});

test('file interrotto o di altro tipo: errore, non un conteggio più basso', async () => {
  const whole = file([{ code: 'A1' }, { code: 'A2' }]);
  await assert.rejects(count(whole.slice(0, -10)), /incompleto/);
  await assert.rejects(count('<html>manutenzione</html>'), /incompleto/);
});

test('scaricato: conteggi accanto ad ARERA e filtro; se fallisce restano quelli di prima', async () => {
  assert.deepEqual(checkSchema(), []);
  const seller = (vat: string, name: string) => ({ vat, name, address: null, site: null, contacts: null });
  saveCatalog([{ commodity: 'POWER', file: 'x', date: TODAY, rows: [seller(ALFA, 'ALFA PROVA'), seller('01234567806', 'GAMMA PROVA')] }]);
  assert.equal(searchCatalog({}).offers, null, 'mai scaricate');
  const before = sqlite.prepare('SELECT * FROM supplier_catalog').all();
  const asked: Array<[string, unknown]> = [];
  await downloadOffers(site({ E: file([{ code: 'A1' }]), G: file([{ code: 'A2', kind: '02' }, { code: 'B1', kind: '02', vat: BETA }]), D: file([]) }, asked), TODAY);
  assert.ok(asked.length === 4 && asked.every(([u, r]) => u.startsWith('https://www.ilportaleofferte.it/') && r === 'error'));
  const all = searchCatalog({});
  assert.deepEqual([all.offers?.date, all.offers?.sellers, all.offers?.unmatched, all.counts.withOffers, all.total], [TODAY, 2, 1, 1, 2]);
  assert.deepEqual(searchCatalog({ withOffers: true }).results.map((r) => [r.vat, r.offers?.power, r.offers?.gas]), [[ALFA, 1, 1]]);
  assert.deepEqual(sqlite.prepare('SELECT * FROM supplier_catalog').all(), before, 'elenco di ARERA intatto');
  assert.equal(computeCatalogDivergences().openCount, 0);
  for (const files of [{ E: file([{ code: 'A1' }]) }, { E: file([{ code: 'A1' }]), G: 'interrotto', D: file([]) }, { E: file([]), G: file([]), D: file([]) }]) {
    await assert.rejects(downloadOffers(site(files as Record<string, string>), TODAY), /Portale Offerte non risponde/);
    assert.equal(offersByVat().info?.sellers, 2);
  }
});
