import type { SupplierRulesConfig } from '../../../shared/src/supplier-rules-engine';
import { operationLabel } from '../components/StatusBadge';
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
const REGIONS: Record<string, string> = { CAMPANIA: 'Campania' };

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
    !r.volturaOnlyLuce && r.allowVolturaGasWithBonusSociale === false && tr('gas non ammesso con bonus sociale')
  ].filter(Boolean).join('; '));
  add(who, tr('Deleghe'), r.allowDelegation && DELEGATIONS[r.allowDelegation]);
  add(who, tr('Più punti in un contratto'), r.allowMultisiteBusiness === false ? tr('Non ammesso') : r.allowMultisiteBusiness && (r.maxMultisitePoints ? tr('Solo aziende, massimo {{n}} per PDA', { n: r.maxMultisitePoints }) : tr('Solo aziende')));
  add(who, tr('Media tensione'), r.allowMediumVoltage && tr('Ammessa'));

  const stop: RuleLine[] = [];
  add(stop, tr('Gas'), r.disallowedGasProfiles?.length && tr('Non vendibile a {{list}}', { list: profiles(r.disallowedGasProfiles) }), 'stop');
  add(stop, tr('Regioni'), r.excludedRegions?.map((x) => REGIONS[x] || x).join(', '), 'stop');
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
