/**
 * Email e numeri di telefono di un cliente scritti anche su altre schede visibili: un avviso, mai un blocco.
 * Nessun segnale sulle schede di altri agenti (solo chi può vedere tutto le confronta tutte).
 * I condomini con lo stesso studio di amministrazione non si segnalano a vicenda.
 */
import { sqlite } from '../../db/connection.js';
import { canAccessAll, type AuthUser } from '../../middleware/auth.js';
import { phoneNumbers } from '../../../../shared/src/contact.js';

/** Campo della scheda → colonna. */
const EMAILS = { email: 'email', emailAmm: 'email_amm', pec: 'pec' } as const;
const PHONES = { cellulare: 'cellulare', telefonoFisso: 'telefono_fisso', telAziendale: 'tel_aziendale', rappCellulare: 'rapp_cellulare' } as const;
const MIXED = { studioAmmContatti: 'studio_amm_contatti', referenteOperativo: 'referente_operativo' } as const;
const EMAIL_COLS = [...Object.values(EMAILS), ...Object.values(MIXED)];
const PHONE_COLS = [...Object.values(PHONES), ...Object.values(MIXED)];
const COLUMNS = [...Object.values(EMAILS), ...Object.values(PHONES), ...Object.values(MIXED)];

export interface ContactWarning {
  field: keyof typeof EMAILS | keyof typeof PHONES | keyof typeof MIXED;
  /** Le altre schede che l'utente può vedere */
  clients: Array<{ id: number; name: string }>;
  /** Mantenuto per compatibilità API: sempre false perché non si segnalano schede di altri agenti */
  others: boolean;
}

const normText = (v: unknown): string => String(v ?? '').trim().replace(/\s+/g, ' ').toUpperCase();

function sameCondoAdmin(a: Row, b: Row): boolean {
  if (a.client_type !== 'CONDOMINIUM' || b.client_type !== 'CONDOMINIUM') return false;
  const [pivaA, pivaB] = [normText(a.studio_amm_piva), normText(b.studio_amm_piva)];
  if (pivaA && pivaB) return pivaA === pivaB;
  const [nomeA, nomeB] = [normText(a.studio_amm_nome), normText(b.studio_amm_nome)];
  return Boolean(nomeA && nomeB && nomeA === nomeB);
}

const EMAIL_TOKEN_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+/g;
const emailKeys = (v: unknown): string[] => (String(v ?? '').toLowerCase().match(EMAIL_TOKEN_RE) ?? [])
  .map((x) => x.replace(/\.+$/, ''))
  .filter((x) => x.length >= 5 && x.includes('@'));

/** Sole cifre, senza +39 o 0039; sotto le 6 cifre non è un numero da confrontare. */
const phoneKeys = (v: unknown): string[] => phoneNumbers(String(v ?? ''))
  .map((n) => n.replace(/[^\d+]/g, '').replace(/^(\+|00)39/, '').replace(/\D/g, ''))
  .filter((n) => n.length >= 6);

/** Per campi a testo libero separa email, parole e trattini con spazi prima di estrarre i numeri. */
const mixedPhoneKeys = (v: unknown): string[] => {
  const cleaned = String(v ?? '')
    .replace(/[a-z0-9._%+-]+@[a-z0-9.-]+/gi, ';')
    .replace(/\s+-\s+/g, ';')
    .replace(/[^\d+;/.,\s-]/g, ';');
  return phoneKeys(cleaned);
};

type Row = Record<string, string | number | null>;

/** `clientId` deve essere una scheda che `user` può già vedere: non si controllano valori liberi. */
export function contactWarnings(clientId: number, user: AuthUser): ContactWarning[] {
  const select = `SELECT id, display_name, assigned_agent_id, client_type, studio_amm_nome, studio_amm_piva, ${COLUMNS.join(', ')} FROM clients`;
  const self = sqlite.prepare(`${select} WHERE id = ?`).get(clientId) as Row | undefined;
  if (!self) return [];
  const wanted = [
    ...Object.entries(EMAILS).map(([field, column]) => ({ field, emails: emailKeys(self[column]), phones: [] as string[] })),
    ...Object.entries(PHONES).map(([field, column]) => ({ field, emails: [] as string[], phones: phoneKeys(self[column]) })),
    ...Object.entries(MIXED).map(([field, column]) => ({ field, emails: emailKeys(self[column]), phones: mixedPhoneKeys(self[column]) }))
  ].filter((w) => w.emails.length || w.phones.length);
  if (!wanted.length) return [];

  const all = canAccessAll(user);
  const scopeSql = all ? '' : ' AND assigned_agent_id = ?';
  const rows = sqlite
    .prepare(`${select} WHERE id <> ?${scopeSql} AND COALESCE(${COLUMNS.join(', ')}) IS NOT NULL ORDER BY display_name, id`)
    .all(...(all ? [clientId] : [clientId, user.id])) as Row[];

  // Il confronto si fa qui e non in SQL: ogni numero va ripulito come quello di partenza. Prima uno sguardo al testo
  // intero della riga: ripulire 10.000 schede numero per numero terrebbe fermo il server troppo a lungo
  const matches = wanted.map(() => [] as Row[]);
  const mixedSet = new Set<string>(Object.values(MIXED));
  for (const row of rows) {
    if (sameCondoAdmin(self, row)) continue;
    const emailText = EMAIL_COLS.map((c) => row[c] ?? '').join(' ').toLowerCase();
    const digits = PHONE_COLS.map((c) => String(row[c] ?? '').replace(/\D/g, '')).join(' ');
    wanted.forEach((w, i) => {
      const emailHit = w.emails.length > 0 && w.emails.some((k) => emailText.includes(k))
        && EMAIL_COLS.some((c) => emailKeys(row[c]).some((k) => w.emails.includes(k)));
      const phoneHit = !emailHit && w.phones.length > 0 && w.phones.some((k) => digits.includes(k))
        && PHONE_COLS.some((c) => (mixedSet.has(c) ? mixedPhoneKeys(row[c]) : phoneKeys(row[c])).some((k) => w.phones.includes(k)));
      if (emailHit || phoneHit) matches[i].push(row);
    });
  }

  const out: ContactWarning[] = [];
  for (const [i, w] of wanted.entries()) {
    const found = matches[i];
    if (!found.length) continue;
    out.push({
      field: w.field as ContactWarning['field'],
      clients: found.map((r) => ({ id: Number(r.id), name: String(r.display_name) })),
      others: false
    });
  }
  return out;
}
