/**
 * Percorso di lavoro di un cliente: dalla situazione attuale (dati, utenze, pratiche, allegati) ricava
 * a che punto sono i sei passi e qual è il prossimo. Solo fatti registrati: nessun testo, nessun accesso al database.
 */
import { CLIENT_TO_COMPLETE } from './missing-data.js';
import { localDayOf } from './local-day.js';

type Row = Record<string, any>;

export type JourneyStep = 'dati' | 'utenza' | 'verifica' | 'pda' | 'pratica' | 'esito';
export type JourneyState = 'done' | 'todo' | 'neutral';
/**
 * nuova: nessuna pratica · ko · rinnovo: fornitura in scadenza o scaduta · bozza: da firmare · invio: firmata, da caricare
 * attesa: esito non ancora arrivato · scadenza: attiva senza data di scadenza · ok: niente da fare
 */
export type JourneySituation = 'nuova' | 'ko' | 'rinnovo' | 'bozza' | 'invio' | 'attesa' | 'scadenza' | 'ok';
export type JourneyMissing = 'nome' | 'identita' | 'contatto' | 'documento' | null;

export interface ClientJourney {
  situation: JourneySituation;
  /** Pratica a cui si riferisce il percorso */
  contract: Row | null;
  /** Altre forniture del cliente che chiedono un'azione */
  others: number;
  /** Primo dato del cliente che manca */
  missing: JourneyMissing;
  steps: Record<JourneyStep, JourneyState>;
  /** Passo da fare adesso; null se non c'è nulla da fare */
  next: JourneyStep | null;
}

const ORDER: JourneySituation[] = ['ko', 'rinnovo', 'bozza', 'invio', 'attesa', 'scadenza'];
const day = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (iso: string, n: number) => day(new Date(Date.parse(iso) + n * 86400000));
/** Una pratica inserita a mano senza data firma vale dal giorno in cui è stata scritta: è il rinnovo, non quella di prima. */
const signed = (c: Row) => localDayOf(String(c.signDate || (c.sourceSection === 'MANUAL' && c.operationType !== 'STORICO_BOLLETTA' && c.createdAt) || ''));
const cmp = (a: Row, b: Row) => signed(a).localeCompare(signed(b)) || a.id - b.id;

/** Stessa fornitura: stesso POD/PDR se indicato in tutte e due le pratiche, altrimenti stessa commodity. */
function sameSupply(a: Row, b: Row): boolean {
  if (a.supplyPointId && b.supplyPointId) return a.supplyPointId === b.supplyPointId;
  return a.commodity === b.commodity || a.commodity === 'DUAL' || b.commodity === 'DUAL';
}

function situationOf(c: Row, horizon: string): JourneySituation {
  switch (c.status) {
    case 'KO': return 'ko';
    case 'BOZZA': return 'bozza';
    case 'FIRMATO': return 'invio';
    case 'IN_LAVORAZIONE': case 'QUALITY_CALL_OTP': return 'attesa';
    case 'SCADUTO': return 'rinnovo';
    case 'ATTIVO':
      if (c.expiryDate) return c.expiryDate <= horizon ? 'rinnovo' : 'ok';
      return c.isIndefinite ? 'ok' : 'scadenza';
    default: return 'ok';
  }
}

export function clientJourney(data: { client: Row; supplyPoints: Row[]; contracts: Row[]; media: Row[]; pdaAvailable?: boolean }, today: string, warnDays = 120): ClientJourney {
  // Senza moduli PDA installati il contratto si compila fuori dal gestionale: il passo non c'è
  const { client, supplyPoints, contracts, media, pdaAvailable = true } = data;
  const priv = client.clientType === 'PRIVATE';
  const docExpiry = priv ? client.docScadenza : client.rappDocScadenza;
  const missing: JourneyMissing = client.displayName === CLIENT_TO_COMPLETE ? 'nome' : !(priv ? client.codiceFiscale : client.partitaIva || client.codiceFiscale) ? 'identita'
    : !(client.cellulare || client.email || client.rappCellulare || client.emailAmm) ? 'contatto'
      : docExpiry && docExpiry < today ? 'documento' : null;

  // Una pratica più recente sulla stessa fornitura chiude quella vecchia; un KO no: la fornitura di prima resta
  const live = contracts.filter((c) => !contracts.some((d) => d.id !== c.id && d.status !== 'KO' && sameSupply(c, d) && cmp(d, c) > 0));
  const horizon = addDays(today, warnDays);
  const items = live.map((c) => ({ c, s: situationOf(c, horizon) }))
    .filter((x) => x.s !== 'ok')
    .sort((a, b) => ORDER.indexOf(a.s) - ORDER.indexOf(b.s) || String(a.c.expiryDate || '9999').localeCompare(String(b.c.expiryDate || '9999')) || cmp(b.c, a.c));

  const focus = items[0];
  const situation: JourneySituation = contracts.length === 0 ? 'nuova' : focus?.s ?? 'ok';
  const contract = focus?.c ?? null;
  const upcoming = live.filter((c) => c.status === 'ATTIVO' && c.expiryDate).sort((a, b) => a.expiryDate.localeCompare(b.expiryDate))[0];

  // Per il rinnovo conta solo una PDA preparata per il rinnovo, non quella della pratica in scadenza
  const since = contract?.expiryDate ? addDays(contract.expiryDate, -Math.max(warnDays, 90)) : today;
  const pda = media.some((m) => String(m.category).startsWith('PDA_')
    && (situation !== 'rinnovo' || (m.contractId !== contract!.id && localDayOf(String(m.createdAt)) >= since)));

  // Dove si prepara una pratica i passi mancanti sono da fare; altrove sono solo un'informazione
  const preparing = situation === 'nuova' || situation === 'rinnovo';
  const lacking: JourneyState = preparing ? 'todo' : 'neutral';
  const steps: Record<JourneyStep, JourneyState> = {
    dati: missing ? 'todo' : 'done',
    utenza: supplyPoints.length ? 'done' : lacking,
    verifica: 'neutral',
    pda: pda ? 'done' : pdaAvailable ? lacking : 'neutral',
    pratica: preparing || situation === 'bozza' ? 'todo' : 'done',
    esito: situation === 'ko' || situation === 'invio' || situation === 'attesa' || situation === 'scadenza' ? 'todo' : situation === 'ok' ? 'done' : 'neutral'
  };
  // Con una pratica già partita viene prima la pratica, poi i dati mancanti del cliente
  const sequence: JourneyStep[] = preparing || situation === 'ko' ? ['dati', 'utenza', 'pda', 'pratica', 'esito'] : ['pratica', 'esito', 'dati'];
  return {
    situation,
    contract: contract ?? (situation === 'ok' ? upcoming ?? [...live].sort(cmp).at(-1) ?? null : null),
    others: Math.max(0, items.length - 1),
    missing,
    steps,
    next: sequence.find((k) => steps[k] === 'todo') ?? null
  };
}
