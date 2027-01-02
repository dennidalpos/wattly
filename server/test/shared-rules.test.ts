import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toNumber } from '../../shared/src/amount.js';
import { clientJourney } from '../../shared/src/client-journey.js';
import { documentsToAsk } from '../../shared/src/contact.js';
import { evaluateSupplierRules } from '../../shared/src/supplier-rules-engine.js';

type Input = Parameters<typeof evaluateSupplierRules>[0];
const run = (client: Partial<Input['client']>, supply: Partial<NonNullable<Input['supplyPoint']>> = {}, mediaCategories: string[] = []) => evaluateSupplierRules({
  supplierSlug: 'alfa',
  supplierRules: { slug: 'alfa', name: 'Alfa', priorityRank: 1, isActiveMandate: true, allowedProfiles: ['PRIVATE'], allowedOperations: ['SWITCH'], excludedOutgoingSuppliers: ['Eni', 'Hera'] },
  client: { clientType: 'PRIVATE', ...client }, supplyPoint: { commodity: 'LUCE', ...supply }, contract: { commodity: 'LUCE', operationType: 'SWITCH' }, mediaCategories
});
const doc = (r: ReturnType<typeof run>, label: string) => r.requiredDocuments.find((d) => d.label.startsWith(label));

test('fornitore attuale non ammesso: solo dall\'inizio di una parola', () => {
  const blocked = (fornitoreAttuale: string) => run({}, { fornitoreAttuale }).blockers.some((b) => b.code === 'OUTGOING_SUPPLIER_BLOCKED');
  for (const name of ['ENI PLENITUDE', 'Gruppo Eni', 'Heracomm']) assert.equal(blocked(name), true, name);
  for (const name of ['Sorgenia', 'Serenissima Energia']) assert.equal(blocked(name), false, name);
});

test('permesso di soggiorno: solo ai cittadini extra-UE', () => {
  assert.equal(doc(run({ cittadinanza: 'ROMENA' }), 'Permesso'), undefined);
  assert.equal(doc(run({ cittadinanza: 'MAROCCHINA' }), 'Permesso')?.present, false);
});

test('correntista diverso: vale il suo documento allegato', () => {
  assert.equal(doc(run({ modalitaPagamento: 'SDD', ccIntestatarioTipo: 'DIVERSO' }, {}, ['DOC_INTESTATARIO_CC']), 'Documento intestatario')?.present, true);
});

test('condominio: niente visura camerale, e basta il codice fiscale del condominio', () => {
  const client = { clientType: 'CONDOMINIUM', displayName: 'CONDOMINIO PROVA', cfAzienda: '90000000001', emailAmm: 'amm@example.com', iban: 'IT' };
  assert.equal(documentsToAsk(client, [], [], '2027-01-02').some((d) => d.includes('visura')), false);
  assert.equal(documentsToAsk({ ...client, clientType: 'BUSINESS' }, [], [], '2027-01-02').some((d) => d.includes('visura')), true);
  assert.equal(clientJourney({ client, supplyPoints: [], contracts: [], media: [] }, '2027-01-02').missing, null);
});

test('numeri: 0.125 è un decimale, 2.700 sono migliaia', () => {
  assert.deepEqual(['0.125', '-0.125', '2.700', '1.234.567'].map(toNumber), [0.125, -0.125, 2700, 1234567]);
});
