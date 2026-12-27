// Dati mancanti da confermare: cosa manca per ogni tipo di cliente e per ogni modulo. Dati inventati, nessun database.
import assert from 'node:assert/strict';
import test from 'node:test';
import { CLIENT_TO_COMPLETE, companyName, missingClient, missingContract, missingDataForm, missingIdentity, missingPda, missingSupply } from '../../shared/src/missing-data.js';

test('cliente: dati diversi per privato, azienda e condominio', () => {
  assert.deepEqual(missingIdentity({ clientType: 'PRIVATE' }), ['cognome', 'nome', 'codiceFiscale', 'contatto']);
  assert.deepEqual(missingIdentity({ clientType: 'BUSINESS', ragioneSociale: '  ' }), ['ragioneSociale', 'partitaIva', 'contatto']);
  assert.deepEqual(missingIdentity({ clientType: 'CONDOMINIUM', ragioneSociale: 'CONDOMINIO PROVA', cfAzienda: '90000000001', emailAmm: 'amm@example.com' }), []);
  assert.deepEqual(missingIdentity({ clientType: 'BUSINESS', displayName: CLIENT_TO_COMPLETE, partitaIva: '1', cellulare: '1' }), ['ragioneSociale']);
  assert.equal(companyName({ displayName: 'BAR PROVA' }), 'BAR PROVA');
});

test('scheda: IBAN solo con addebito su conto, documento del rappresentante per le aziende', () => {
  const full = { clientType: 'PRIVATE', cognome: 'A', nome: 'B', codiceFiscale: 'C', email: 'a@example.com', residenzaVia: 'V', residenzaComune: 'M', docNumero: '1' };
  assert.deepEqual(missingClient(full), ['iban']);
  assert.deepEqual(missingClient({ ...full, modalitaPagamento: 'BOLLETTINO' }), []);
  assert.deepEqual(missingClient({ ...full, clientType: 'BUSINESS', ragioneSociale: 'X', iban: 'I' }), ['rappresentante', 'documento']);
});

test('utenza: con lo stesso indirizzo conta quello del cliente', () => {
  const sp = { code: 'X', fornitoreAttuale: 'Y', consumoAnnuo: 0 };
  assert.deepEqual(missingSupply(sp, { residenzaVia: 'V', residenzaComune: 'M' }, true), []);
  assert.deepEqual(missingSupply(sp, { residenzaVia: 'V', residenzaComune: 'M' }, false), ['indirizzoFornitura']);
  assert.deepEqual(missingSupply({}, {}, true), ['codiceUtenza', 'indirizzoFornitura', 'fornitoreAttuale', 'consumo']);
});

test('pratica: una dual non chiede l\'utenza', () => {
  assert.deepEqual(missingContract({ commodity: 'LUCE' }), ['mandato', 'utenza', 'stato', 'offerta', 'dataFirma']);
  assert.deepEqual(missingContract({ commodity: 'DUAL', mandateId: 1, status: 'BOZZA', offerName: 'X', signDate: '2026-01-01' }), []);
});

test('scheda raccolta dati e PDA', () => {
  assert.deepEqual(missingDataForm('privati', {}, {}), ['cognome', 'nome', 'codiceFiscale', 'contatto', 'documento', 'indirizzo', 'commodity', 'iban']);
  assert.deepEqual(missingDataForm('business', { ragione_sociale: 'X', partita_iva: '1', rapp_nome: 'Y', email_amm: 'a', sede_legale_via: 'V', sede_legale_comune: 'M' }, { fornitura_gas: true, pag_bollettino: true }), ['pdr']);
  assert.deepEqual(missingPda({ isBusiness: false, cognome: 'A', nome: 'B', cf: 'C', email: 'd' }, ['LUCE'], false), ['cellulare', 'iban']);
  assert.deepEqual(missingPda({ isBusiness: true, ragioneSociale: 'A', piva: 'B', rappNomeCognome: 'C', email: 'd', haGas: true, pagamentoBollettino: true }, ['LUCE', 'GAS'], false), ['pdr']);
});

test('PDA: il nome del correntista manca solo con l\'addebito e un correntista diverso', () => {
  const d = { isBusiness: false, cognome: 'A', nome: 'B', cf: 'C', email: 'd', cellulare: '1', iban: 'I', pagamentoSdd: true, intestatario: 'B A', sepaNome: '' };
  assert.deepEqual(missingPda(d, ['LUCE'], false), ['sepaNome']);
  assert.deepEqual(missingPda({ ...d, iban: '', pagamentoSdd: false }, ['LUCE'], false), ['iban', 'sepaNome']);
  assert.deepEqual(missingPda({ ...d, sepaNome: 'B A' }, ['LUCE'], false), []);
  assert.deepEqual(missingPda({ ...d, pagamentoSdd: false, pagamentoBollettino: true }, ['LUCE'], false), []);
  assert.deepEqual(missingPda({ ...d, pagamentoSdd: false }, ['LUCE'], true), []);
});
