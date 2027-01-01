/**
 * Primi passi di chi inizia: cosa è fatto e cosa manca, per l'amministratore e per l'agente. Solo regole, senza testi né
 * accesso al database. Un passo è fatto quando i dati sono validi, non quando esiste una riga qualsiasi. Guida, non blocca.
 */
import { clientIssues, supplyIssues } from './issues.js';
import { companyName, missingIdentity, type MissingKey } from './missing-data.js';
import { validateCF, validateEmail, validatePhone, validatePIVA } from './validators.js';

type Row = Record<string, any>;

export type StepKey = 'organizzazione' | 'copie' | 'fornitori' | 'agenzie' | 'modulo' | 'portale' | 'agente' | 'dati' | 'mandato' | 'cliente' | 'fornitura' | 'pratica';
export type StepState = 'fatto' | 'daFare' | 'facoltativo';
/** Ciò che manca a un passo, oltre ai dati mancanti già noti di clienti e forniture. */
export type StepGap =
  | MissingKey | 'inquadramento' | 'datiInquadramento' | 'nomeCompleto' | 'codiceFiscaleOPiva' | 'cellulare' | 'email' | 'datiErrati'
  | 'mandatoNonAttivo' | 'mandatoFuoriDate' | 'mandatoSenzaFornitori' | 'codiceAgente';
export interface FirstStep { key: StepKey; state: StepState; missing: StepGap[]; /** Cliente su cui continuare. */ clientId?: number }

interface AdminFacts { agencyName: string; backupDir: string; suppliers: number; /** Agenzie con fornitori e mandati diretti. */ mandates: number; modules: number; portals: number; linkedPortals: number; agents: number; worksAlone: boolean }
interface MandateFacts { status: string; startDate: string | null; endDate: string | null; suppliers: number; codes: number }
/** Riga di cliente, fornitura e pratica con i nomi dei campi delle API; `followsMain`: fornitura all'indirizzo della scheda. */
export interface AgentFacts {
  profile: Row;
  /** Dati del profilo che oggi impediscono nuove pratiche e PDA; vuoto con la tolleranza o la deroga. */
  blockedBy?: string[];
  /** Falso per chi lavora su tutti i clienti senza mandati propri (backoffice). */
  needsMandate: boolean;
  mandates: MandateFacts[];
  clients: Row[];
  supplies: Array<{ supply: Row; client: Row; followsMain: boolean }>;
  contracts: Row[];
}

const has = (v: unknown) => String(v ?? '').trim() !== '';
const step = (key: StepKey, missing: StepGap[] | null, optional = false): FirstStep =>
  ({ key, state: missing && missing.length === 0 ? 'fatto' : optional ? 'facoltativo' : 'daFare', missing: missing ?? [] });
const done = (ok: boolean): StepGap[] | null => (ok ? [] : null);

/** La riga a cui manca meno: è quella su cui conviene continuare. Nessuna riga = null. */
function closest<T>(rows: T[], gaps: (row: T) => StepGap[]): { row: T; gaps: StepGap[] } | null {
  let best: { row: T; gaps: StepGap[] } | null = null;
  for (const row of rows) {
    const g = gaps(row);
    if (!best || g.length < best.gaps.length) best = { row, gaps: g };
    if (g.length === 0) break;
  }
  return best;
}

export function profileGaps(p: Row, blockedBy: string[] = []): StepGap[] {
  const cf = String(p.codiceFiscale ?? '').trim(), piva = String(p.vatNumber ?? '').trim();
  return ([
    ['inquadramento', !blockedBy.includes('agentFigure')],
    ['nomeCompleto', (has(p.nome) && has(p.cognome)) || has(p.ragioneSociale)],
    ['codiceFiscaleOPiva', (has(cf) && (/^\d{11}$/.test(cf) ? validatePIVA(cf).ok : validateCF(cf).ok)) || (has(piva) && validatePIVA(piva).ok)],
    ['cellulare', has(p.cellulare) && validatePhone(String(p.cellulare))],
    ['email', has(p.email) && validateEmail(String(p.email))],
    // Dati d'identità che le voci sopra non vedono, per esempio il codice fiscale di chi ha scritto solo la P.IVA: senza, la prima pratica viene rifiutata
    ['datiInquadramento', blockedBy.length === 0 || blockedBy.includes('agentFigure')]
  ] as Array<[StepGap, boolean]>).filter(([, ok]) => !ok).map(([k]) => k);
}

function mandateGaps(m: MandateFacts, today: string): StepGap[] {
  const gaps: StepGap[] = [];
  if (m.status !== 'ATTIVO') gaps.push('mandatoNonAttivo');
  if ((m.startDate && m.startDate > today) || (m.endDate && m.endDate < today)) gaps.push('mandatoFuoriDate');
  if (m.suppliers === 0) gaps.push('mandatoSenzaFornitori');
  return gaps;
}

const wrong = (issues: Array<{ level: string }>): StepGap[] => (issues.some((i) => i.level === 'correggere') ? ['datiErrati'] : []);
const contractGaps = (c: Row): StepGap[] => [...(has(c.mandateId) ? [] : ['mandato' as const]), ...(c.commodity === 'DUAL' || has(c.supplyPointId) ? [] : ['utenza' as const])];

/** Passi necessari ancora da fare. */
export const openSteps = (steps: FirstStep[] = []): number => steps.filter((s) => s.state === 'daFare').length;

/**
 * Completati una volta, i primi passi restano completati anche se poi manca qualcosa. Si ricomincia solo quando i dati di
 * base non ci sono più (`hasBase` falso): un dato solo che manca non basta.
 */
export const stepsCompleted = (saved: boolean, steps: FirstStep[], hasBase: boolean): boolean => openSteps(steps) === 0 || (saved && hasBase);

export function adminSteps(f: AdminFacts): FirstStep[] {
  return [
    // Prima chi seguirà i clienti: non serve avere già dei fornitori
    step('agente', done(f.agents > 0 || f.worksAlone)),
    step('organizzazione', done(has(f.agencyName))),
    step('fornitori', done(f.suppliers > 0)),
    // Facoltativi: il mandato di ogni agente è tra i suoi passi, e un'agenzia può non avere un modulo
    step('agenzie', done(f.mandates > 0), true),
    step('modulo', done(f.modules > 0), true),
    ...(f.portals > 0 ? [step('portale', done(f.linkedPortals > 0), true)] : []),
    // Senza una cartella scelta le copie si fanno lo stesso, accanto ai dati
    step('copie', done(has(f.backupDir)), true)
  ];
}

export function agentSteps(f: AgentFacts, today: string): FirstStep[] {
  const mandate = closest(f.mandates, (m) => mandateGaps(m, today))?.gaps ?? null;
  const client = closest(f.clients, (c) => [...missingIdentity({ ...c, ragioneSociale: companyName(c) }), ...wrong(clientIssues(c))]);
  const supply = closest(f.supplies, ({ supply: s, client: c, followsMain }) => {
    const address = followsMain ? has(c.residenzaVia) && has(c.residenzaComune) : has(s.via) && has(s.comune);
    return [...(has(s.code) ? [] : ['codiceUtenza' as const]), ...(address ? [] : ['indirizzoFornitura' as const]), ...wrong(supplyIssues(s, c, followsMain))];
  });
  const contract = closest(f.contracts, contractGaps);
  // Senza ancora una fornitura o una pratica si continua sul cliente già inserito
  const on = (id: unknown) => { const n = Number(id ?? supply?.row.supply.clientId ?? client?.row.id); return n ? { clientId: n } : {}; };
  // Il codice agente si può avere anche dopo: si segnala senza tenere aperto il passo
  const noCode = mandate?.length === 0 && !f.mandates.some((m) => mandateGaps(m, today).length === 0 && m.codes > 0);
  return [
    step('dati', profileGaps(f.profile, f.blockedBy)),
    ...(f.needsMandate ? [{ ...step('mandato', mandate), ...(noCode ? { missing: ['codiceAgente' as const] } : {}) }] : []),
    { ...step('cliente', client?.gaps ?? null), ...(client ? { clientId: Number(client.row.id) } : {}) },
    { ...step('fornitura', supply?.gaps ?? null), ...on(supply?.row.supply.clientId) },
    { ...step('pratica', contract?.gaps ?? null), ...on(contract?.row.clientId) }
  ];
}
