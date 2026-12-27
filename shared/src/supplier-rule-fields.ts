/**
 * Voci delle regole di un fornitore che si modificano dall'interfaccia: tipo del campo, valori e argomento. Il server
 * controlla con lo stesso elenco. Le altre voci (nome, fonti lette dai documenti) non si toccano da qui.
 */
import type { RuleSource, SupplierRulesConfig } from './supplier-rules-engine.js';

export type RuleSectionKey = 'who' | 'stop' | 'pay' | 'docs' | 'confirm' | 'notes';
export type RuleField =
  /** Vero o assente */
  | { kind: 'flag' }
  /** Sì, no, non indicato */
  | { kind: 'yesNo' }
  | { kind: 'number'; max: number }
  | { kind: 'text' }
  /** Elenco libero: una voce per riga, o separate da virgola se `comma` */
  | { kind: 'list'; comma?: boolean }
  | { kind: 'choice'; values: ReadonlyArray<string | true> }
  | { kind: 'choices'; values: readonly string[]; required?: boolean };

export const REGION_PROVINCES: Record<string, string[]> = {
  ABRUZZO: ['AQ', 'CH', 'PE', 'TE'], BASILICATA: ['MT', 'PZ'], CALABRIA: ['CS', 'CZ', 'KR', 'RC', 'VV'], CAMPANIA: ['AV', 'BN', 'CE', 'NA', 'SA'],
  'EMILIA-ROMAGNA': ['BO', 'FC', 'FE', 'FO', 'MO', 'PC', 'PR', 'RA', 'RE', 'RN'], 'FRIULI-VENEZIA GIULIA': ['GO', 'PN', 'TS', 'UD'], LAZIO: ['FR', 'LT', 'RI', 'RM', 'VT'],
  LIGURIA: ['GE', 'IM', 'SP', 'SV'], LOMBARDIA: ['BG', 'BS', 'CO', 'CR', 'LC', 'LO', 'MB', 'MI', 'MN', 'PV', 'SO', 'VA'], MARCHE: ['AN', 'AP', 'FM', 'MC', 'PS', 'PU'],
  MOLISE: ['CB', 'IS'], PIEMONTE: ['AL', 'AT', 'BI', 'CN', 'NO', 'TO', 'VB', 'VC'], PUGLIA: ['BA', 'BR', 'BT', 'FG', 'LE', 'TA'],
  SARDEGNA: ['CA', 'CI', 'GA', 'MD', 'NU', 'OG', 'OR', 'OT', 'SS', 'SU', 'VS'], SICILIA: ['AG', 'CL', 'CT', 'EN', 'ME', 'PA', 'RG', 'SR', 'TP'],
  TOSCANA: ['AR', 'FI', 'GR', 'LI', 'LU', 'MS', 'PI', 'PO', 'PT', 'SI'], 'TRENTINO-ALTO ADIGE': ['BZ', 'TN'], UMBRIA: ['PG', 'TR'], "VALLE D'AOSTA": ['AO'],
  VENETO: ['BL', 'PD', 'RO', 'TV', 'VE', 'VI', 'VR']
};

const CLIENTS = ['PRIVATE', 'BUSINESS', 'CONDOMINIUM'] as const;
const flag = { kind: 'flag' } as const;
const yesNo = { kind: 'yesNo' } as const;
const number = (max: number) => ({ kind: 'number', max }) as const;

export const RULE_FIELDS: Record<RuleSectionKey, Partial<Record<keyof SupplierRulesConfig, RuleField>>> = {
  who: {
    allowedProfiles: { kind: 'choices', values: CLIENTS, required: true },
    allowedOperations: { kind: 'choices', values: ['SWITCH', 'VOLTURA', 'SUBENTRO', 'PRIMA_ATTIVAZIONE', 'RINNOVO'], required: true },
    volturaOnlyLuce: flag, volturaOnlySameProfile: flag, allowVolturaGasWithBonusSociale: flag, requireGasReadingOnVoltura: flag,
    blockVolturaMediumVoltage: flag, blockVolturaBusinessToPrivate: flag,
    allowDelegation: { kind: 'choice', values: ['YES', 'LEGAL_TUTOR_ONLY', 'OVER80_PARENTAL_1ST', 'NO'] }, over80RequiresDelegation: flag,
    allowMediumVoltage: yesNo, allowMultisiteBusiness: yesNo, maxMultisitePoints: number(1000)
  },
  stop: {
    disallowedGasProfiles: { kind: 'choices', values: ['CONDOMINIUM', 'PARISH'] },
    excludedRegions: { kind: 'choices', values: Object.keys(REGION_PROVINCES) }, excludedCaps: { kind: 'list', comma: true },
    maxAgeYears: number(130), minBirthYearResidential: number(2100), maxBusinessKwh: number(1e9), maxBusinessSmc: number(1e9),
    excludedOutgoingSuppliers: { kind: 'list', comma: true }, excludeSalvaguardia: flag, blockVatNumberDomesticUse: { kind: 'choice', values: [true, 'LUCE', 'GAS'] }
  },
  pay: {
    requireRidFor: { kind: 'choices', values: [...CLIENTS, 'ALTRI_USI_CF'] }, requireRidAboveKwh: number(1e9), requireRidAboveSmc: number(1e9), requireRidForMediumVoltage: flag,
    billingFrequency: { kind: 'text' }, requireEmailForAll: flag, requireNonPecEmailForBusiness: flag, requireMobileForAll: flag, requireLandlineAboveKwh: number(1e9),
    requirePecForBusiness: flag, requirePecOrSdiForBusiness: flag, minBusinessLuceKwhForCommission: number(1e9)
  },
  docs: {
    requireBillForAll: flag, requireBillForBusiness: flag, maxBillAgeMonths: number(120), requireVisuraForBusiness: flag, maxVisuraAgeMonths: number(120),
    requireColorId: flag, requireItalianDocForForeigners: flag, requireTesseraSanitaria: flag, requireStampForBusiness: flag, requireContactModeDeclaration: flag,
    requireGasProfileCode4: flag, foreignBornMustOwnOrDepositEur: number(1e6), allowVatExemptionAtSignup: yesNo, originalDocsDeadline: { kind: 'text' }
  },
  confirm: { confirmationMethod: { kind: 'text' }, requireQcTimeSlot: flag, qcSupplierNumbers: { kind: 'list', comma: true }, qcInternalNumbers: { kind: 'list', comma: true } },
  notes: { borderlineNotes: { kind: 'list' } }
};

export const RULE_FIELD_OF = new Map<string, RuleField>(Object.values(RULE_FIELDS).flatMap((s) => Object.entries(s) as Array<[string, RuleField]>));

/** Voci che nessuno modifica dall'interfaccia: arrivano solo dai moduli, le altre sconosciute si scartano. */
export const OTHER_RULE_KEYS: ReadonlySet<string> = new Set<keyof SupplierRulesConfig>(['sources', 'forbidSellerDirectContactDuringQc']);

/** Documento da cui vengono le regole: nome del file e due giorni AAAA-MM-GG. */
export function isRuleSource(x: unknown): x is RuleSource {
  const s = x as RuleSource | null;
  const day = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
  return Boolean(s) && typeof s === 'object' && typeof s!.file === 'string' && s!.file !== '' && day(s!.docDate) && day(s!.readAt);
}

/** Valore pronto da salvare; `undefined` = voce tolta, `null` = valore non ammesso. */
export function readRuleValue(field: RuleField, v: unknown): unknown {
  if (v === undefined || v === null || v === '') return field.kind === 'choices' && field.required ? null : undefined;
  switch (field.kind) {
    case 'flag': return typeof v === 'boolean' ? v : null;
    case 'yesNo': return typeof v === 'boolean' ? v : null;
    case 'number': { const n = Number(v); return Number.isFinite(n) && n >= 0 && n <= field.max ? n || undefined : null; }
    case 'text': return typeof v === 'string' && v.length <= 1000 ? v.trim() || undefined : null;
    case 'list': {
      if (!Array.isArray(v) || v.length > 2000 || v.some((x) => typeof x !== 'string' || x.length > 1000)) return null;
      const list = [...new Set((v as string[]).map((x) => x.trim()).filter(Boolean))];
      return list.length ? list : undefined;
    }
    case 'choice': return field.values.includes(v as string | true) ? v : null;
    case 'choices': {
      if (!Array.isArray(v) || v.some((x) => !field.values.includes(x as string))) return null;
      const list = field.values.filter((x) => (v as string[]).includes(x));
      return list.length ? list : field.required ? null : undefined;
    }
  }
}

/** Voci fissate per un'affiliazione al posto di quelle generali; `null` = voce vuota anche se quella generale ha un valore. */
export type RuleDifferences = Record<string, unknown>;

/** Valore di una voce in forma unica per i confronti: vuoto, assente e spunta tolta sono la stessa cosa (`null`). */
export function plainRuleValue(field: RuleField, v: unknown): unknown {
  const read = readRuleValue(field, v);
  // Un valore salvato e oggi non più ammesso si confronta com'è
  const x = read === null ? v : read;
  return x === undefined || x === '' || (field.kind === 'flag' && x === false) ? null : x;
}

/** Di `values` solo le voci che cambiano davvero rispetto alle regole generali, più quelle rimaste come in `fixed` (già fissate), anche se oggi sono uguali. */
export function onlyDifferences(general: object, values: Record<string, unknown>, fixed: RuleDifferences = {}): RuleDifferences {
  const base = general as Record<string, unknown>;
  const out: RuleDifferences = {};
  for (const [k, field] of RULE_FIELD_OF) {
    if (!(k in values)) continue;
    const v = plainRuleValue(field, values[k]);
    const same = (x: unknown) => JSON.stringify(v) === JSON.stringify(plainRuleValue(field, x));
    if (!same(base[k]) || (k in fixed && same(fixed[k]))) out[k] = v;
  }
  return out;
}

/** Regole che valgono per un'affiliazione: le generali con le sue differenze. */
export function withDifferences<T extends object>(general: T, differences: RuleDifferences): T {
  const out = { ...general } as Record<string, unknown>;
  for (const [k, v] of Object.entries(differences)) {
    if (!RULE_FIELD_OF.has(k)) continue;
    if (v === null) delete out[k]; else out[k] = v;
  }
  return out as T;
}
