/**
 * Regole operative e avvisi legati al profilo fiscale e al regime dell'agente (#229).
 * - Solo i dati d'identità mancanti (dopo la tolleranza e senza sblocco dell'amministratore) bloccano nuove pratiche e PDA.
 * - Gli altri dati mancanti del profilo danno un avviso.
 * - Gli avvisi di legge (soglie, tesserino, continuità procacciatore, forfettario) non bloccano mai.
 * - Un dipendente o interno non riceve avvisi di legge.
 */
import {
  isBlockingProfileField,
  missingProfileFields,
  parseWorkMethods,
  profileFieldLabel,
  type AgentProfileData
} from '../../../../shared/src/agent-profile.js';
import { localDay } from '../../../../shared/src/local-day.js';
import type { SourceKey } from '../../../../shared/src/sources.js';
import { sqlite } from '../../db/connection.js';
import { HttpError, type AuthUser } from '../../middleware/auth.js';
import { commissionRows } from '../contracts/commissions.js';

export interface AgentWarning {
  code: string;
  severity: 'warning' | 'info';
  message: string;
  field?: string;
  link?: string;
  sourceKey?: SourceKey;
}

export interface AgentStatus {
  complete: boolean;
  missing: Array<{ field: string; label: string }>;
  /** Quelli di `missing` che bloccano nuove pratiche e PDA, se non c'è tolleranza o deroga. */
  blocking: Array<{ field: string; label: string }>;
  graceUntil: string | null;
  inGrace: boolean;
  unlocked: boolean;
  isEmployee: boolean;
  blockedForNewWork: boolean;
  warnings: AgentWarning[];
}

interface UserStatusRow {
  id: number;
  role: string;
  ownClients: number;
  agentFigure: string | null;
  subjectType: string | null;
  hasVat: number | null;
  taxRegime: string | null;
  sdi: string | null;
  ateco: string | null;
  mandateScope: string | null;
  reaNumber: string | null;
  reaProv: string | null;
  sciaDate: string | null;
  hasCollaborators: number | null;
  legalForm: string | null;
  legalRep: string | null;
  companyKind: string | null;
  incaricoDate: string | null;
  badgeNumber: string | null;
  badgeExpiry: string | null;
  incaricatoMode: string | null;
  workMethodsJson: string | null;
  nome: string | null;
  cognome: string | null;
  ragioneSociale: string | null;
  codiceFiscale: string | null;
  vatNumber: string | null;
  email: string | null;
  pec: string | null;
  phone: string | null;
  cellulare: string | null;
  birthDate: string | null;
  birthPlace: string | null;
  birthProv: string | null;
  indirizzoVia: string | null;
  indirizzoCiv: string | null;
  indirizzoCap: string | null;
  indirizzoComune: string | null;
  indirizzoProv: string | null;
  iban: string | null;
  enasarco: string | null;
  profileGraceUntil: string | null;
  profileUnlocked: number;
}

const triBool = (v: number | null | undefined): boolean | null => (v === null || v === undefined ? null : Boolean(Number(v)));

const toUtcDayMs = (isoDay: string): number => {
  const [y, m, d] = isoDay.split('-').map(Number);
  return Date.UTC(y, (m || 1) - 1, d || 1);
};

const daysBetween = (fromDay: string, toDay: string): number => Math.round((toUtcDayMs(toDay) - toUtcDayMs(fromDay)) / 86_400_000);

const yearAgoDay = (today: string): string => {
  const [y, m, d] = today.split('-').map(Number);
  return localDay(0, new Date((y || 2000) - 1, (m || 1) - 1, d || 1));
};

const fmtEur = (n: number): string => n.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+,)/g, '.');
const itDate = (iso: string): string => iso.slice(0, 10).split('-').reverse().join('/');

const profileLinkFor = (field?: string | null): string =>
  field ? `/impostazioni/profilo?campo=${field}#account` : '/impostazioni/profilo#account';

/** Somma delle provvigioni pagate nell'anno indicato, letta da `commissionRows`. */
function annualPaidTotal(userId: number, year: string): number {
  const row = sqlite
    .prepare(`${commissionRows(userId)} SELECT TOTAL(importo) as total FROM righe WHERE gruppo = 'pagato' AND substr(data_pagamento, 1, 4) = ?`)
    .get(year) as { total: number } | undefined;
  return Math.round(Number(row?.total || 0) * 100) / 100;
}

/** Verifica se un procacciatore ha pratiche in almeno 3 mesi distinti negli ultimi 12 per lo stesso preponente. */
function continuousPrincipalFor(userId: number, today: string): { principalName: string; months: number } | null {
  const from = yearAgoDay(today);
  const row = sqlite
    .prepare(
      `SELECT COALESCE(CAST(c.mandate_id AS TEXT), 's:' || LOWER(TRIM(c.supplier_name))) as principalKey,
              COALESCE(MAX(a.name), MAX(c.supplier_name)) as principalName,
              COUNT(DISTINCT substr(c.sign_date, 1, 7)) as months
       FROM contracts c
       LEFT JOIN agent_mandates m ON m.id = c.mandate_id
       LEFT JOIN agencies a ON a.id = m.agency_id
       WHERE c.assigned_agent_id = ?
         AND c.status <> 'BOZZA'
         AND c.sign_date IS NOT NULL
         AND c.sign_date >= ?
         AND c.sign_date <= ?
       GROUP BY principalKey
       HAVING months >= 3
       ORDER BY months DESC, principalName ASC
       LIMIT 1`
    )
    .get(userId, from, today) as { principalName: string; months: number } | undefined;
  return row ? { principalName: String(row.principalName || ''), months: Number(row.months) } : null;
}

export function evaluateAgentStatus(userId: number, today = localDay()): AgentStatus {
  const row = sqlite
    .prepare(
      `SELECT id, role, own_clients as ownClients,
              agent_figure as agentFigure, subject_type as subjectType, has_vat as hasVat, tax_regime as taxRegime,
              sdi, ateco, mandate_scope as mandateScope, rea_number as reaNumber, rea_prov as reaProv,
              scia_date as sciaDate, has_collaborators as hasCollaborators, legal_form as legalForm,
              legal_rep as legalRep, company_kind as companyKind, incarico_date as incaricoDate,
              badge_number as badgeNumber, badge_expiry as badgeExpiry, incaricato_mode as incaricatoMode,
              work_methods_json as workMethodsJson,
              nome, cognome, ragione_sociale as ragioneSociale, codice_fiscale as codiceFiscale, vat_number as vatNumber,
              email, pec, phone, cellulare, birth_date as birthDate, birth_place as birthPlace, birth_prov as birthProv,
              indirizzo_via as indirizzoVia, indirizzo_civ as indirizzoCiv, indirizzo_cap as indirizzoCap,
              indirizzo_comune as indirizzoComune, indirizzo_prov as indirizzoProv, iban, enasarco,
              profile_grace_until as profileGraceUntil, profile_unlocked as profileUnlocked
       FROM users WHERE id = ?`
    )
    .get(userId) as unknown as UserStatusRow | undefined;

  if (!row) {
    return {
      complete: true,
      missing: [],
      blocking: [],
      graceUntil: null,
      inGrace: false,
      unlocked: false,
      isEmployee: false,
      blockedForNewWork: false,
      warnings: []
    };
  }

  const profile: AgentProfileData = {
    agentFigure: row.agentFigure,
    subjectType: row.subjectType,
    hasVat: triBool(row.hasVat),
    taxRegime: row.taxRegime,
    sdi: row.sdi,
    ateco: row.ateco,
    mandateScope: row.mandateScope,
    reaNumber: row.reaNumber,
    reaProv: row.reaProv,
    sciaDate: row.sciaDate,
    hasCollaborators: triBool(row.hasCollaborators),
    legalForm: row.legalForm,
    legalRep: row.legalRep,
    companyKind: row.companyKind,
    incaricoDate: row.incaricoDate,
    badgeNumber: row.badgeNumber,
    badgeExpiry: row.badgeExpiry,
    incaricatoMode: row.incaricatoMode,
    workMethods: parseWorkMethods(row.workMethodsJson),
    nome: row.nome,
    cognome: row.cognome,
    ragioneSociale: row.ragioneSociale,
    codiceFiscale: row.codiceFiscale,
    vatNumber: row.vatNumber,
    email: row.email,
    pec: row.pec,
    phone: row.phone,
    cellulare: row.cellulare,
    birthDate: row.birthDate,
    birthPlace: row.birthPlace,
    birthProv: row.birthProv,
    indirizzoVia: row.indirizzoVia,
    indirizzoCiv: row.indirizzoCiv,
    indirizzoCap: row.indirizzoCap,
    indirizzoComune: row.indirizzoComune,
    indirizzoProv: row.indirizzoProv,
    iban: row.iban,
    enasarco: row.enasarco
  };

  const missingKeys = missingProfileFields(profile);
  const missing = missingKeys.map((field) => ({ field, label: profileFieldLabel(field) }));
  const blocking = missing.filter((m) => isBlockingProfileField(m.field));
  const complete = missing.length === 0;
  const graceUntil = row.profileGraceUntil ? String(row.profileGraceUntil) : null;
  const inGrace = Boolean(graceUntil && today <= graceUntil);
  const unlocked = Boolean(Number(row.profileUnlocked));
  const isEmployee = profile.agentFigure === 'DIPENDENTE';
  const worksOnClients = Boolean(Number(row.ownClients)) || row.role === 'agent';
  const blockedForNewWork = blocking.length > 0 && !inGrace && !unlocked && worksOnClients;
  const warnings: AgentWarning[] = [];

  if (blocking.length > 0 && inGrace && !unlocked && worksOnClients) {
    const daysLeft = Math.max(0, daysBetween(today, graceUntil!));
    const firstField = blocking[0].field;
    warnings.push({
      code: 'PROFILE_GRACE',
      severity: 'warning',
      message: daysLeft === 1
        ? 'Profilo incompleto: resta 1 giorno per completarlo prima del blocco di nuove pratiche e PDA.'
        : `Profilo incompleto: restano ${daysLeft} giorni per completarlo prima del blocco di nuove pratiche e PDA.`,
      field: firstField,
      link: profileLinkFor(firstField)
    });
  }

  // L'elenco dei dati lo scrive la pagina, da `missing` e `blocking`
  const other = missing.find((m) => !isBlockingProfileField(m.field));
  if (other && worksOnClients) {
    warnings.push({
      code: 'PROFILE_INCOMPLETE',
      severity: 'warning',
      message: 'Profilo da completare. Questi dati non bloccano nuove pratiche e PDA.',
      field: other.field,
      link: profileLinkFor(other.field)
    });
  }

  // Dipendente o interno: zero avvisi di legge
  if (!isEmployee) {
    const year = today.slice(0, 4);
    const needsAnnual =
      (profile.agentFigure === 'INCARICATO' && profile.incaricatoMode === 'OCCASIONALE')
      || (profile.agentFigure === 'PROCACCIATORE' && profile.hasVat === false)
      || profile.taxRegime === 'FORFETTARIO';
    const annualPaid = needsAnnual ? annualPaidTotal(userId, year) : 0;

    if (profile.agentFigure === 'INCARICATO' && profile.incaricatoMode === 'OCCASIONALE') {
      if (annualPaid > 5000) {
        warnings.push({
          code: 'INCARICATO_OVER_5000',
          severity: 'warning',
          message: `Hai superato 5.000 euro di compensi nel ${year} (${fmtEur(annualPaid)} €): per la vendita a domicilio occasionale verifica la soglia con il commercialista (L. 173/2005, art. 3).`,
          field: 'incaricatoMode',
          link: profileLinkFor('incaricatoMode'),
          sourceKey: 'vendita-domicilio'
        });
      } else if (annualPaid >= 4000) {
        warnings.push({
          code: 'INCARICATO_NEAR_5000',
          severity: 'warning',
          message: `Sei vicino a 5.000 euro di compensi nel ${year} (${fmtEur(annualPaid)} €): per la vendita a domicilio occasionale verifica la soglia con il commercialista (L. 173/2005, art. 3).`,
          field: 'incaricatoMode',
          link: profileLinkFor('incaricatoMode'),
          sourceKey: 'vendita-domicilio'
        });
      }
    }

    if (profile.agentFigure === 'PROCACCIATORE' && profile.hasVat === false) {
      if (annualPaid > 5000) {
        warnings.push({
          code: 'PROCACCIATORE_OVER_5000',
          severity: 'warning',
          message: `Hai superato 5.000 euro di compensi nel ${year} (${fmtEur(annualPaid)} €): oltre questa soglia si applicano i contributi INPS gestione separata (DL 269/2003, art. 44, comma 2).`,
          field: 'hasVat',
          link: profileLinkFor('hasVat'),
          sourceKey: 'contributi-occasionali'
        });
      } else if (annualPaid >= 4000) {
        warnings.push({
          code: 'PROCACCIATORE_NEAR_5000',
          severity: 'warning',
          message: `Sei vicino a 5.000 euro di compensi nel ${year} (${fmtEur(annualPaid)} €): oltre questa soglia si applicano i contributi INPS gestione separata (DL 269/2003, art. 44, comma 2).`,
          field: 'hasVat',
          link: profileLinkFor('hasVat'),
          sourceKey: 'contributi-occasionali'
        });
      }
    }

    if (profile.agentFigure === 'PROCACCIATORE') {
      const continuous = continuousPrincipalFor(userId, today);
      if (continuous) {
        warnings.push({
          code: 'PROCACCIATORE_CONTINUOUS',
          severity: 'warning',
          message: `Hai pratiche in ${continuous.months} mesi diversi negli ultimi 12 mesi per ${continuous.principalName}: un rapporto continuativo può essere considerato agenzia. Verifica con il commercialista.`,
          field: 'agentFigure',
          link: profileLinkFor('agentFigure'),
          sourceKey: 'procacciatore-enasarco'
        });
      }
    }

    if (profile.agentFigure === 'INCARICATO' && profile.badgeExpiry) {
      if (profile.badgeExpiry < today) {
        warnings.push({
          code: 'BADGE_EXPIRED',
          severity: 'warning',
          message: `Il tesserino di riconoscimento è scaduto il ${itDate(profile.badgeExpiry)}: aggiornalo nel profilo.`,
          field: 'badgeExpiry',
          link: profileLinkFor('badgeExpiry'),
          sourceKey: 'vendita-domicilio'
        });
      } else if (daysBetween(today, profile.badgeExpiry) <= 30) {
        warnings.push({
          code: 'BADGE_EXPIRING',
          severity: 'warning',
          message: `Il tesserino di riconoscimento scade il ${itDate(profile.badgeExpiry)}: ricordati di rinnovarlo.`,
          field: 'badgeExpiry',
          link: profileLinkFor('badgeExpiry'),
          sourceKey: 'vendita-domicilio'
        });
      }
    }

    if (profile.taxRegime === 'FORFETTARIO') {
      if (annualPaid > 100000) {
        warnings.push({
          code: 'FORFETTARIO_OVER_100000',
          severity: 'warning',
          message: `Hai superato 100.000 euro di provvigioni nel ${year} (${fmtEur(annualPaid)} €): uscita immediata dal regime forfettario. Contatta subito il commercialista.`,
          field: 'taxRegime',
          link: profileLinkFor('taxRegime'),
          sourceKey: 'forfettario'
        });
      } else if (annualPaid > 85000) {
        warnings.push({
          code: 'FORFETTARIO_OVER_85000',
          severity: 'warning',
          message: `Hai superato 85.000 euro di provvigioni nel ${year} (${fmtEur(annualPaid)} €): verifica con il commercialista l'uscita dal regime forfettario dall'anno successivo.`,
          field: 'taxRegime',
          link: profileLinkFor('taxRegime'),
          sourceKey: 'forfettario'
        });
      } else if (annualPaid >= 70000) {
        warnings.push({
          code: 'FORFETTARIO_NEAR_85000',
          severity: 'warning',
          message: `Sei vicino alla soglia di 85.000 euro di provvigioni nel ${year} (${fmtEur(annualPaid)} €) per il regime forfettario: verifica con il commercialista.`,
          field: 'taxRegime',
          link: profileLinkFor('taxRegime'),
          sourceKey: 'forfettario'
        });
      }
    }
  }

  return {
    complete,
    missing,
    blocking,
    graceUntil,
    inGrace,
    unlocked,
    isEmployee,
    blockedForNewWork,
    warnings
  };
}

/** Blocca la creazione di nuove pratiche o PDA se l'agente opera su un proprio cliente senza i dati d'identità nel profilo. */
export function assertAgentCanCreateWork(actor: AuthUser, assignedAgentId: number): void {
  if (actor.id !== assignedAgentId) return;
  const status = evaluateAgentStatus(actor.id);
  if (!status.blockedForNewWork) return;
  const firstField = status.blocking[0]?.field ?? 'agentFigure';
  throw new HttpError(403, 'Completa il tuo profilo agente prima di creare nuove pratiche o PDA.', {
    code: 'AGENT_PROFILE_INCOMPLETE',
    missing: status.blocking,
    firstField,
    link: profileLinkFor(firstField)
  });
}

/** Un agente monomandatario non può avere più di un mandato non cessato. */
export function assertSingleMandateAllowed(userId: number, newStatus: string, exceptMandateId = 0): void {
  if (newStatus === 'CESSATO') return;
  const user = sqlite
    .prepare('SELECT agent_figure as agentFigure, mandate_scope as mandateScope FROM users WHERE id = ?')
    .get(userId) as { agentFigure: string | null; mandateScope: string | null } | undefined;
  if (user?.agentFigure !== 'AGENTE' || user?.mandateScope !== 'MONOMANDATARIO') return;
  const other = sqlite
    .prepare("SELECT id FROM agent_mandates WHERE user_id = ? AND status <> 'CESSATO' AND id <> ? LIMIT 1")
    .get(userId, exceptMandateId);
  if (other) {
    throw new HttpError(409, 'Il profilo è impostato come agente monomandatario: non è possibile avere più di un mandato attivo o sospeso.', {
      field: 'status',
      link: '/impostazioni/profilo#account'
    });
  }
}
