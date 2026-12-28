import assert from 'node:assert/strict';
import { test } from 'node:test';
import { callNumber, channelHref, clientMessage, documentsToAsk, mailAddress, mobileNumber, needsConsentWarning, phoneNumbers, telHref } from '../../shared/src/contact.js';
import { CLIENT_TO_COMPLETE } from '../../shared/src/missing-data.js';

test('cellulare: prefisso aggiunto solo se manca, fissi esclusi', () => {
  for (const [value, expected] of [
    ['333 1234567', '393331234567'], ['+39 333.1234567', '393331234567'], ['0039 333 1234567', '393331234567'], ['393331234567', '393331234567'],
    ['393 1234567', '393931234567'], ['02 1234567 / 347-1234567', '393471234567'], ['+41 79 123 45 67', '41791234567'],
    ['02 1234567', null], ['+39 02 1234567', null], ['333', null], ['', null], [null, null]
  ] as Array<[string | null, string | null]>) assert.equal(mobileNumber(value), expected, String(value));
});

test('avviso sul consenso: solo consumatori senza consenso, telefonata, proposta e memo scadenza', () => {
  const channels = ['call', 'whatsapp', 'telegram', 'mail'] as const;
  const kinds = ['proposta', 'scadenza', 'documenti', 'libero'] as const;
  const warned = (client: Parameters<typeof needsConsentWarning>[0]) => channels.flatMap((c) => (c === 'call' ? [undefined] : kinds).filter((k) => needsConsentWarning(client, c, k)).map((k) => (k ? `${c} ${k}` : c)));
  for (const consensoMarketing of [false, 0, null, undefined]) {
    assert.deepEqual(warned({ clientType: 'PRIVATE', consensoMarketing }), ['call', 'whatsapp proposta', 'whatsapp scadenza', 'telegram proposta', 'telegram scadenza']);
  }
  for (const client of [{ clientType: 'PRIVATE', consensoMarketing: true }, { clientType: 'PRIVATE', consensoMarketing: 1 }, { clientType: 'BUSINESS', consensoMarketing: false }, { clientType: 'CONDOMINIUM', consensoMarketing: 0 }]) {
    assert.deepEqual(warned(client), [], JSON.stringify(client));
  }
});

test('barra: divide due numeri interi, non il prefisso dal resto', () => {
  for (const [value, expected] of [
    ['333/1234567', ['333/1234567']], ['0376/123456', ['0376/123456']], ['+39 0376/123456', ['+39 0376/123456']], ['0039 333/1234567', ['0039 333/1234567']],
    ['333 1234567 / 02 1234567', ['333 1234567', '02 1234567']], ['333/1234567 / 02/1234567', ['333/1234567', '02/1234567']], ['333/1234567; 0376/123456, 02 1234567', ['333/1234567', '0376/123456', '02 1234567']],
    ['/ 333 1234567 /', ['/ 333 1234567']], ['', []], [null, []],
    ['333/123/4567', ['333/123/4567']], ['333/123/4567 / 02/1234567', ['333/123/4567', '02/1234567']], ['02/123456/333/1234567', ['02/123456', '333/1234567']],
    ['333/123/0456 / 02/1234567', ['333/123/0456', '02/1234567']], ['333 1234567 / 1234', ['333 1234567', '1234']], ['333 1234567/casa', ['333 1234567', 'casa']],
    ['+39 333/123/4567', ['+39 333/123/4567']], ['0376 123456/7', ['0376 123456', '7']], ['333 1234567/12', ['333 1234567', '12']], ['345678/02 1234567', ['345678', '02 1234567']]
  ] as Array<[string | null, string[]]>) assert.deepEqual(phoneNumbers(value), expected, String(value));
  assert.deepEqual(phoneNumbers('333/1234567 / 0376/123456').map(telHref), ['tel:3331234567', 'tel:0376123456']);
  assert.equal(mobileNumber('333/123/4567'), '393331234567');
  assert.equal(mobileNumber('333 1234567/12'), '393331234567');
  assert.equal(mobileNumber('0376/123456 / 333/1234567'), '393331234567');
  assert.equal(channelHref('whatsapp', { phone: '333/1234567' }, ''), 'https://wa.me/393331234567');
});

test('numero da chiamare: il cellulare, altrimenti il fisso', () => {
  assert.equal(callNumber('333 1234567', '0376 123456'), '333 1234567');
  for (const empty of [null, '', '-']) assert.equal(callNumber(empty, '0376 123456'), '0376 123456');
  assert.equal(callNumber(null, null), null);
});

test('link dei canali: testo codificato, null senza recapito', () => {
  assert.equal(channelHref('whatsapp', { phone: '333 1234567' }, 'Ciao & buon\ngiorno'), 'https://wa.me/393331234567?text=Ciao%20%26%20buon%0Agiorno');
  assert.equal(channelHref('telegram', { phone: '333 1234567' }, ''), 'https://t.me/+393331234567');
  assert.equal(channelHref('mail', { email: 'a+b@example.com' }, 'uno\ndue', 'Oggetto è'), 'mailto:a%2Bb@example.com?subject=Oggetto%20%C3%A8&body=uno%0D%0Adue');
  assert.equal(channelHref('mail', { email: 'non valida' }, 'x'), null);
  assert.equal(channelHref('whatsapp', { phone: '02 1234567', email: 'a@example.com' }, 'x'), null);
  assert.equal(mailAddress('a@example.com, b@example.com'), 'a@example.com');
  assert.equal(channelHref('mail', { email: 'a@example.com?bcc=b@example.com' }, ''), null, 'nessun destinatario aggiunto dal campo email');
});

const client = { clientType: 'PRIVATE', nome: 'MARIA', cognome: "D'AMICO", displayName: "D'AMICO MARIA" };
const base = { client, contracts: [] as Array<Record<string, unknown>>, supplyPoints: [], media: [], agent: 'Anna Prova', org: 'Studio Prova', today: '2026-12-23' };

test('testi: nome, scadenza e documenti presi dalla scheda', () => {
  assert.match(clientMessage('proposta', base).text, /^Buongiorno Maria D'Amico,[\s\S]*Anna Prova\nStudio Prova$/);
  assert.match(clientMessage('proposta', { ...base, client: { clientType: 'COMPANY', displayName: CLIENT_TO_COMPLETE } }).text, /^Buongiorno,\n/);
  const contracts = [{ status: 'ATTIVO', expiryDate: '2027-02-01', commodity: 'GAS', supplierName: 'Beta' }, { status: 'ATTIVO', expiryDate: '2026-12-01', commodity: 'LUCE', supplierName: 'Alfa' }, { status: 'KO', expiryDate: '2020-01-01' }];
  // L'etichetta interna del nome ("P.IVA") non deve arrivare al cliente
  assert.match(clientMessage('proposta', { ...base, client: { clientType: 'COMPANY', displayName: 'BAR PROVA (P.IVA)', ragioneSociale: 'BAR PROVA' } }).text, /^Buongiorno BAR PROVA,\n/);
  assert.match(clientMessage('scadenza', { ...base, contracts }).text, /fornitura luce con Alfa sono scadute il 01\/12\/2026/);
  assert.match(clientMessage('scadenza', base).text, /sono in scadenza/);
});

test('documenti da chiedere: solo quelli che mancano', () => {
  assert.deepEqual(documentsToAsk({ ...client, codiceFiscale: 'X', iban: 'IT' }, [{ category: 'PATENTE' }, { category: 'BOLLETTA_LUCE' }], [{ commodity: 'LUCE' }], '2026-12-23'), []);
  assert.deepEqual(documentsToAsk({ ...client, codiceFiscale: 'X', iban: 'IT', docScadenza: '2026-01-01' }, [{ category: 'PATENTE' }], [{ commodity: 'GAS' }], '2026-12-23'), ['documento d\'identità valido (fronte e retro)', 'ultima bolletta del gas (tutte le pagine)']);
});
