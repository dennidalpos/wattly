import type { SupplierRulesConfig } from '../../../shared/src/supplier-rules-engine';
import { plainRuleValue, RULE_FIELD_OF, type RuleSectionKey } from '../../../shared/src/supplier-rule-fields';
import { operationLabel } from '../components/records/StatusBadge';
import { tr } from '../i18n';
import { fmtNumber } from './format';

export interface RuleLine { label: string; value: string; tone?: 'stop' }
export interface RuleSection { title: string; lines: RuleLine[] }

const PROFILES: Record<string, string> = {
  PRIVATE: tr('Privati'), BUSINESS: tr('Aziende'), CONDOMINIUM: tr('Condomini'), PARISH: tr('Parrocchie'), ALTRI_USI_CF: tr('Altri usi con codice fiscale')
};
const DELEGATIONS: Record<string, string> = {
  NO: tr('Non ammesse'), YES: tr('Ammesse'), LEGAL_TUTOR_ONLY: tr('Solo con tutela legale'), OVER80_PARENTAL_1ST: tr('Obbligatoria da 80 anni: parente di 1° grado')
};
/** Regione come si scrive: "VALLE D'AOSTA" → "Valle d'Aosta". */
const regionLabel = (x: string) => x.toLowerCase().replace(/(^|[\s-])\p{L}/gu, (c) => c.toUpperCase()).replace("D'aosta", "d'Aosta");

/** Valore di una regola come si legge nel modulo. */
export const ruleValueLabel = (v: string | true): string => {
  if (v === true) return tr('Luce e gas');
  if (v === 'LUCE' || v === 'GAS') return tr(v);
  if (PROFILES[v]) return PROFILES[v];
  if (DELEGATIONS[v]) return DELEGATIONS[v];
  return operationLabel(v) !== v ? operationLabel(v) : regionLabel(v);
};

export const RULE_SECTION_TITLES: Record<RuleSectionKey, string> = {
  who: tr('Cosa si può fare'), stop: tr('Cosa non è ammesso'), pay: tr('Pagamento e contatti'), docs: tr('Documenti'), confirm: tr('Conferma del cliente'), notes: tr('Casi particolari e note')
};

/** Nome di ogni regola nel modulo di modifica. */
export const RULE_LABELS: Record<string, string> = {
  allowedProfiles: tr('Clienti ammessi'), allowedOperations: tr('Operazioni ammesse'),
  volturaOnlyLuce: tr('Voltura solo per la luce'), volturaOnlySameProfile: tr('Voltura solo tra clienti dello stesso tipo'),
  allowVolturaGasWithBonusSociale: tr('Voltura gas ammessa anche con bonus sociale'), requireGasReadingOnVoltura: tr('Voltura gas: serve la lettura del contatore'),
  blockVolturaMediumVoltage: tr('Voltura non ammessa in media tensione'), blockVolturaBusinessToPrivate: tr('Voltura non ammessa da azienda a privato'),
  allowDelegation: tr('Deleghe'), over80RequiresDelegation: tr('Oltre gli 80 anni serve un delegato'), allowMediumVoltage: tr('Media tensione ammessa'),
  allowMultisiteBusiness: tr('Aziende: più punti in un contratto'), maxMultisitePoints: tr('Numero massimo di punti in un contratto'),
  disallowedGasProfiles: tr('Gas non vendibile a'), excludedRegions: tr('Regioni escluse'), excludedCaps: tr('CAP esclusi'),
  maxAgeYears: tr('Età massima del cliente (anni)'), minBirthYearResidential: tr('Anno di nascita minimo'),
  maxBusinessKwh: tr('Consumo massimo aziende (kWh all\'anno)'), maxBusinessSmc: tr('Consumo massimo aziende (Smc all\'anno)'),
  excludedOutgoingSuppliers: tr('Fornitori attuali non ammessi'), excludeSalvaguardia: tr('Non ammessi i clienti in Salvaguardia o ultima istanza'),
  blockVatNumberDomesticUse: tr('P.IVA con uso domestico residente: non gestibile per'),
  requireRidFor: tr('Addebito su conto (SDD) obbligatorio per'), requireRidAboveKwh: tr('SDD obbligatorio oltre (kWh all\'anno)'), requireRidAboveSmc: tr('SDD obbligatorio oltre (Smc all\'anno)'),
  requireRidForMediumVoltage: tr('SDD obbligatorio in media tensione'), billingFrequency: tr('Frequenza di fatturazione'),
  requireEmailForAll: tr('Email obbligatoria per tutti'), requireNonPecEmailForBusiness: tr('Aziende: email obbligatoria oltre alla PEC'), requireMobileForAll: tr('Cellulare obbligatorio per tutti'),
  requireLandlineAboveKwh: tr('Aziende: telefono fisso obbligatorio oltre (kWh all\'anno)'), requirePecForBusiness: tr('Aziende: PEC obbligatoria'), requirePecOrSdiForBusiness: tr('Aziende: PEC o codice SDI obbligatorio'),
  minBusinessLuceKwhForCommission: tr('Aziende: provvigione luce solo oltre (kWh all\'anno)'),
  requireBillForAll: tr('Bolletta obbligatoria per tutti'), requireBillForBusiness: tr('Bolletta obbligatoria per le aziende'), maxBillAgeMonths: tr('Bolletta: età massima (mesi)'),
  requireVisuraForBusiness: tr('Visura camerale obbligatoria per le aziende'), maxVisuraAgeMonths: tr('Visura camerale: età massima (mesi)'),
  requireColorId: tr('Documento d\'identità a colori'), requireItalianDocForForeigners: tr('Documento italiano anche per i clienti stranieri'), requireTesseraSanitaria: tr('Tessera sanitaria obbligatoria'),
  requireStampForBusiness: tr('Timbro obbligatorio per le aziende'), requireContactModeDeclaration: tr('Dichiarazione su come è stato contattato il cliente'),
  requireGasProfileCode4: tr('Gas: profilo di prelievo di 4 caratteri'), foreignBornMustOwnOrDepositEur: tr('Nati all\'estero senza casa di proprietà: deposito (€)'),
  allowVatExemptionAtSignup: tr('IVA e accise agevolate chieste alla firma'), originalDocsDeadline: tr('Consegna dei contratti originali'),
  confirmationMethod: tr('Come avviene la conferma'), requireQcTimeSlot: tr('Fascia oraria della telefonata da indicare'),
  qcSupplierNumbers: tr('Numeri da cui chiama il fornitore'), qcInternalNumbers: tr('Numeri da cui chiama l\'ufficio'), borderlineNotes: tr('Casi particolari')
};

/** Valore di una voce del modulo in parole, per confrontarla con la regola generale. */
export function ruleText(name: string, value: unknown): string {
  const field = RULE_FIELD_OF.get(name)!;
  const v = plainRuleValue(field, value);
  if (field.kind === 'flag') return v ? tr('Sì') : tr('No');
  if (v === null) return tr('nessuna regola');
  switch (field.kind) {
    case 'yesNo': return v ? tr('Sì') : tr('No');
    // Gli anni non vogliono il punto delle migliaia
    case 'number': return field.max < 1e4 ? String(v) : fmtNumber(Number(v), 2);
    case 'list': return (v as string[]).map((x) => (field.comma ? x : tr(x))).join(field.comma ? ', ' : ' · ');
    case 'choices': return (v as string[]).map(ruleValueLabel).join(', ');
    case 'choice': return ruleValueLabel(v as string | true);
    default: return String(v);
  }
}

const profiles = (list: string[]) => list.map((p) => PROFILES[p] || p).join(', ');

/** Soglia in kWh e Smc, per la parte indicata. */
const limits = (kwh?: number, smc?: number) => [kwh ? `${fmtNumber(kwh)} kWh` : '', smc ? `${fmtNumber(smc)} Smc` : ''].filter(Boolean).join(' / ');

/** Regole di un fornitore in parole semplici: solo le voci davvero presenti, divise per argomento. */
export function describeRules(r: Partial<SupplierRulesConfig>): RuleSection[] {
  const who: RuleLine[] = [];
  const add = (to: RuleLine[], label: string, value: string | false | 0 | undefined | null, tone?: 'stop') => { if (value) to.push({ label, value, tone }); };
  const voltura = r.allowedOperations?.includes('VOLTURA');

  add(who, tr('Clienti'), r.allowedProfiles && profiles(r.allowedProfiles));
  add(who, tr('Operazioni'), r.allowedOperations?.map(operationLabel).join(', '));
  add(who, tr('Voltura'), voltura && [
    r.volturaOnlyLuce && tr('solo luce'),
    r.volturaOnlySameProfile && tr('solo tra clienti dello stesso tipo'),
    r.requireGasReadingOnVoltura && tr('per il gas serve la lettura del contatore'),
    r.blockVolturaMediumVoltage && tr('non in media tensione'),
    r.blockVolturaBusinessToPrivate && tr('non da azienda a privato'),
    !r.volturaOnlyLuce && !r.allowVolturaGasWithBonusSociale && tr('gas non ammesso con bonus sociale')
  ].filter(Boolean).join('; '));
  add(who, tr('Deleghe'), r.allowDelegation && DELEGATIONS[r.allowDelegation]);
  add(who, tr('Più punti in un contratto'), r.allowMultisiteBusiness === false ? tr('Non ammesso') : r.allowMultisiteBusiness && (r.maxMultisitePoints ? tr('Solo aziende, massimo {{n}} per PDA', { n: r.maxMultisitePoints }) : tr('Solo aziende')));
  add(who, tr('Media tensione'), r.allowMediumVoltage && tr('Ammessa'));

  const stop: RuleLine[] = [];
  add(stop, tr('Gas'), r.disallowedGasProfiles?.length && tr('Non vendibile a {{list}}', { list: profiles(r.disallowedGasProfiles) }), 'stop');
  add(stop, tr('Regioni'), r.excludedRegions?.map(regionLabel).join(', '), 'stop');
  add(stop, tr('CAP'), r.excludedCaps?.join(', '), 'stop');
  add(stop, tr('Età'), [r.maxAgeYears && tr('oltre {{n}} anni', { n: r.maxAgeYears }), r.minBirthYearResidential && tr('nati prima del {{n}}', { n: r.minBirthYearResidential })].filter(Boolean).join('; '), 'stop');
  add(stop, tr('Consumi aziende'), (r.maxBusinessKwh || r.maxBusinessSmc) && tr('oltre {{v}} all\'anno', { v: limits(r.maxBusinessKwh, r.maxBusinessSmc) }), 'stop');
  add(stop, tr('Media tensione'), r.allowMediumVoltage === false && tr('Non ammessa'), 'stop');
  add(stop, tr('Fornitore attuale'), [...(r.excludedOutgoingSuppliers || []), ...(r.excludeSalvaguardia ? [tr('Salvaguardia / ultima istanza')] : [])].join(', '), 'stop');
  add(stop, tr('P.IVA con uso domestico residente'), r.blockVatNumberDomesticUse && (r.blockVatNumberDomesticUse === true ? tr('Non gestibile') : r.blockVatNumberDomesticUse === 'LUCE' ? tr('Non gestibile per la luce') : tr('Non gestibile per il gas')), 'stop');

  const pay: RuleLine[] = [];
  const rid = [
    r.requireRidFor?.length && profiles(r.requireRidFor),
    (r.requireRidAboveKwh || r.requireRidAboveSmc) && tr('consumi oltre {{v}}', { v: limits(r.requireRidAboveKwh, r.requireRidAboveSmc) }),
    r.requireRidForMediumVoltage && tr('media tensione')
  ].filter(Boolean).join('; ');
  add(pay, tr('RID obbligatorio per'), rid || tr('nessuno'));
  add(pay, tr('Fatturazione'), r.billingFrequency);
  add(pay, tr('Email'), r.requireEmailForAll ? tr('Obbligatoria per tutti') : r.requireNonPecEmailForBusiness && tr('Obbligatoria per le aziende, oltre alla PEC'));
  add(pay, tr('Cellulare'), r.requireMobileForAll && tr('Obbligatorio per tutti'));
  add(pay, tr('Telefono fisso'), r.requireLandlineAboveKwh && tr('Obbligatorio per le aziende oltre {{v}}', { v: limits(r.requireLandlineAboveKwh) }));
  add(pay, tr('PEC'), r.requirePecForBusiness ? tr('Obbligatoria per le aziende') : r.requirePecOrSdiForBusiness && tr('PEC o codice SDI obbligatorio per le aziende'));

  const docs: RuleLine[] = [];
  const age = r.maxBillAgeMonths ? tr('non più vecchia di {{n}} mesi', { n: r.maxBillAgeMonths }) : '';
  add(docs, tr('Bolletta'), (r.requireBillForAll || r.requireBillForBusiness || age) && [r.requireBillForAll ? tr('Obbligatoria per tutti') : r.requireBillForBusiness ? tr('Obbligatoria per le aziende') : '', age].filter(Boolean).join(', '));
  const visura = r.maxVisuraAgeMonths ? tr('non più vecchia di {{n}} mesi', { n: r.maxVisuraAgeMonths }) : '';
  add(docs, tr('Visura camerale'), (r.requireVisuraForBusiness || visura) && [r.requireVisuraForBusiness ? tr('Obbligatoria per le aziende') : tr('Se richiesta'), visura].filter(Boolean).join(', '));
  add(docs, tr('Documento d\'identità'), [r.requireColorId && tr('a colori'), r.requireItalianDocForForeigners && tr('italiano anche per i clienti stranieri')].filter(Boolean).join('; '));
  add(docs, tr('Tessera sanitaria'), r.requireTesseraSanitaria && tr('Obbligatoria'));
  add(docs, tr('Timbro'), r.requireStampForBusiness && tr('Obbligatorio per le aziende'));
  add(docs, tr('Modalità di contatto'), r.requireContactModeDeclaration && tr('Dichiarazione obbligatoria'));
  add(docs, tr('Profilo di prelievo gas'), r.requireGasProfileCode4 && tr('4 caratteri'));
  add(docs, tr('Nati all\'estero'), r.foreignBornMustOwnOrDepositEur && tr('Casa di proprietà o deposito di {{n}} €', { n: fmtNumber(r.foreignBornMustOwnOrDepositEur) }));
  add(docs, tr('IVA e accise agevolate'), r.allowVatExemptionAtSignup === false && tr('Le chiede il cliente dopo l\'attivazione'));
  add(docs, tr('Contratti originali'), r.originalDocsDeadline);
  add(docs, tr('Provvigione luce aziende'), r.minBusinessLuceKwhForCommission && tr('Solo sopra {{v}} all\'anno', { v: limits(r.minBusinessLuceKwhForCommission) }));

  const confirm: RuleLine[] = [];
  add(confirm, tr('Come avviene'), r.confirmationMethod);
  add(confirm, tr('Fascia oraria'), r.requireQcTimeSlot && tr('Da indicare sulla pratica'));
  add(confirm, tr('Chiama il fornitore da'), r.qcSupplierNumbers?.join(' · '));
  add(confirm, tr('Chiama l\'ufficio da'), r.qcInternalNumbers?.join(' · '));

  return [
    { title: tr('Cosa si può fare'), lines: who },
    { title: tr('Cosa non è ammesso'), lines: stop },
    { title: tr('Pagamento e contatti'), lines: pay },
    { title: tr('Documenti'), lines: docs },
    { title: tr('Conferma del cliente'), lines: confirm }
  ].filter((s) => s.lines.length > 0);
}
