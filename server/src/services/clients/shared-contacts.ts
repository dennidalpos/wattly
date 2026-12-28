/**
 * Email e numeri di telefono di un cliente scritti anche su altre schede: un avviso, mai un blocco.
 * Delle schede che l'utente non può vedere si dice solo che esistono: né quante, né di chi.
 */
import { sqlite } from '../../db/connection.js';
import { canAccessAll, type AuthUser } from '../../middleware/auth.js';
import { phoneNumbers } from '../../../../shared/src/contact.js';

/** Campo della scheda → colonna. */
const EMAILS = { email: 'email', emailAmm: 'email_amm', pec: 'pec' } as const;
const PHONES = { cellulare: 'cellulare', telefonoFisso: 'telefono_fisso', telAziendale: 'tel_aziendale', rappCellulare: 'rapp_cellulare' } as const;
const COLUMNS = [...Object.values(EMAILS), ...Object.values(PHONES)];

export interface ContactWarning {
  field: keyof typeof EMAILS | keyof typeof PHONES;
  /** Le altre schede che l'utente può vedere */
  clients: Array<{ id: number; name: string }>;
  /** Vero se il recapito è anche su schede che non può vedere */
  others: boolean;
}

const emailKeys = (v: unknown): string[] => String(v ?? '').toLowerCase().split(/[\s,;]+/).filter((x) => x.length >= 5 && x.includes('@'));
/** Sole cifre, senza +39 o 0039; sotto le 6 cifre non è un numero da confrontare. */
const phoneKeys = (v: unknown): string[] => phoneNumbers(String(v ?? ''))
  .map((n) => n.replace(/[^\d+]/g, '').replace(/^(\+|00)39/, '').replace(/\D/g, ''))
  .filter((n) => n.length >= 6);

type Row = Record<string, string | number | null>;

/** `clientId` deve essere una scheda che `user` può già vedere: non si controllano valori liberi. */
export function contactWarnings(clientId: number, user: AuthUser): ContactWarning[] {
  const select = `SELECT id, display_name, assigned_agent_id, ${COLUMNS.join(', ')} FROM clients`;
  const self = sqlite.prepare(`${select} WHERE id = ?`).get(clientId) as Row | undefined;
  if (!self) return [];
  const wanted = [
    ...Object.entries(EMAILS).map(([field, column]) => ({ field, keys: emailKeys(self[column]), email: true })),
    ...Object.entries(PHONES).map(([field, column]) => ({ field, keys: phoneKeys(self[column]), email: false }))
  ].filter((w) => w.keys.length);
  if (!wanted.length) return [];

  const rows = sqlite.prepare(`${select} WHERE id <> ? AND COALESCE(${COLUMNS.join(', ')}) IS NOT NULL ORDER BY display_name, id`).all(clientId) as Row[];
  // Il confronto si fa qui e non in SQL: ogni numero va ripulito come quello di partenza. Prima uno sguardo al testo
  // intero della riga: ripulire 10.000 schede numero per numero terrebbe fermo il server troppo a lungo
  const matches = wanted.map(() => [] as Row[]);
  for (const row of rows) {
    const emailText = Object.values(EMAILS).map((c) => row[c] ?? '').join(' ').toLowerCase();
    const digits = Object.values(PHONES).map((c) => String(row[c] ?? '').replace(/\D/g, '')).join(' ');
    wanted.forEach((w, i) => {
      if (!w.keys.some((k) => (w.email ? emailText : digits).includes(k))) return;
      const [columns, keys] = w.email ? [Object.values(EMAILS), emailKeys] as const : [Object.values(PHONES), phoneKeys] as const;
      if (columns.some((c) => keys(row[c]).some((k) => w.keys.includes(k)))) matches[i].push(row);
    });
  }

  const all = canAccessAll(user);
  const out: ContactWarning[] = [];
  for (const [i, w] of wanted.entries()) {
    const found = matches[i];
    if (!found.length) continue;
    const visible = found.filter((r) => all || r.assigned_agent_id === user.id);
    out.push({
      field: w.field as ContactWarning['field'],
      clients: visible.map((r) => ({ id: Number(r.id), name: String(r.display_name) })),
      others: visible.length < found.length
    });
  }
  return out;
}
