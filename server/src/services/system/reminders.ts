/**
 * Avvisi email delle scadenze: al massimo un messaggio al giorno a ogni agente, con le forniture e i documenti d'identità
 * del proprio portafoglio, i propri mandati e i loro documenti che entrano nei 120, 60 o 30 giorni dalla scadenza.
 * - Spento finché chi gestisce le impostazioni non lo attiva; ai clienti non si scrive mai.
 * - Ogni scadenza si segnala una volta a 120 giorni, una a 60 e una a 30 (tabella `deadline_notices`): se la data cambia o il cliente
 *   passa a un altro agente, l'avviso riparte. Un giorno senza novità non manda nulla.
 * - La password della casella è cifrata come quelle dei portali e non torna mai all'interfaccia.
 */
import nodemailer, { type Transporter } from 'nodemailer';
import { sqlite } from '../../db/connection.js';
import { decryptSecret, encryptSecret } from './secrets.js';
import { endingMandates, endingRecordFiles } from '../suppliers/supplier-info.js';
import { automaticsPaused } from './restore-outcome.js';
import { NOT_RENEWED, renewedIds } from '../contracts/renewals.js';
import { getSettings } from './settings.js';
import { localDay, localDayOf } from '../../../../shared/src/local-day.js';

export interface MailSettings {
  enabled: boolean;
  /** Ora locale del server da cui parte l'invio, 0-23 */
  hour: number;
  host: string;
  port: number;
  /** ssl = cifrata da subito (465), starttls = cifratura obbligatoria dopo il collegamento (587), none = in chiaro, solo per un server interno */
  security: 'ssl' | 'starttls' | 'none';
  user: string;
  from: string;
  /** Indirizzo con cui gli agenti aprono il gestionale, per i collegamenti nel messaggio; vuoto = nessun collegamento */
  appUrl: string;
}

interface ReminderRun {
  at: string;
  ok: boolean;
  sent: number;
  items: number;
  /** Agenti con scadenze da segnalare ma senza email nella scheda utente */
  withoutEmail: string[];
  error?: string;
  trigger: string;
}

interface Item { kind: 'CONTRACT' | 'DOC' | 'MANDATE' | 'FILE'; id: number; path: string; client: string; expiry: string; stage: 30 | 60 | 120; what: string }
interface Agent { id: number; name: string; email: string }

const DEFAULTS: MailSettings = { enabled: false, hour: 8, host: '', port: 465, security: 'ssl', user: '', from: '', appUrl: '' };

function readKey<T>(key: string): T | null {
  const r = sqlite.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as { value: string } | undefined;
  try { return r ? (JSON.parse(r.value) as T) : null; } catch { return null; }
}

function writeKey(key: string, value: unknown) {
  sqlite
    .prepare('INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
    .run(key, JSON.stringify(value), new Date().toISOString());
}

export function getMailSettings(): MailSettings & { hasPassword: boolean } {
  const { secret, ...s } = readKey<Partial<MailSettings> & { secret?: string }>('_mail') || {};
  return { ...DEFAULTS, ...s, hasPassword: Boolean(secret) };
}

/**
 * `password`: assente = resta quella salvata. Se cambiano server, porta, cifratura o utente quella salvata si toglie:
 * altrimenti basterebbe indicare un altro server per farsela mandare.
 */
export function saveMailSettings(next: MailSettings, password?: string) {
  const prev = readKey<MailSettings & { secret?: string }>('_mail');
  const sameBox = prev && prev.host === next.host && prev.port === next.port && prev.security === next.security && prev.user === next.user;
  const secret = password ? encryptSecret(password) : sameBox ? prev.secret : undefined;
  writeKey('_mail', { ...next, secret });
}

export const lastReminders = () => readKey<ReminderRun>('_lastReminders');

function transport(s: MailSettings): Transporter {
  const secret = readKey<{ secret?: string }>('_mail')?.secret;
  const pass = decryptSecret(secret);
  if (s.user && !pass) throw new Error('Password della casella mancante: scriverla e salvare');
  return nodemailer.createTransport({
    host: s.host,
    port: s.port,
    secure: s.security === 'ssl',
    requireTLS: s.security === 'starttls',
    ignoreTLS: s.security === 'none',
    auth: s.user ? { user: s.user, pass: pass || '' } : undefined,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000
  });
}

/** Errore di invio in parole semplici; il dettaglio tecnico resta nel registro del server. */
function readable(e: unknown): Error {
  const err = e as { code?: string; message?: string };
  console.error('[Avvisi]', err.code || '', err.message);
  switch (err.code) {
    case 'EAUTH': return new Error('Il server di posta ha rifiutato utente o password');
    case 'EDNS': return new Error('Server di posta non trovato: controllare il nome');
    case 'ETIMEDOUT': case 'ECONNECTION': case 'ESOCKET': case 'ETLS':
      return new Error('Collegamento al server di posta non riuscito: controllare nome, porta e cifratura');
    case 'EENVELOPE': return new Error('Il server di posta ha rifiutato il mittente o il destinatario');
    default: return err.code ? new Error('Invio non riuscito: dettagli nel registro del server') : (e as Error);
  }
}

/** Dove si trova un documento in scadenza; `id` = mandato, agenzia o fornitore a cui è allegato. */
const RECORD_PAGE = {
  mandate: () => '/fornitori/mandati',
  agency: (id: number) => { const key = `a:${id}`; return `/fornitori/agenzie/${key}/documenti`; },
  supplier: (id: number) => `/fornitori?fornitore=${id}`
};

/** Scadenze di un agente ancora da segnalare. */
function pendingItems(agentId: number, renewed: string): Item[] {
  const today = localDay();
  const in30 = localDay(30);
  const in60 = localDay(60);
  const until = localDay(120);
  const rows = sqlite
    .prepare(
      `SELECT 'CONTRACT' as kind, c.id, cl.id as clientId, cl.display_name as client, c.expiry_date as expiry, c.commodity, c.supplier_name as supplier, sp.code
         FROM contracts c JOIN clients cl ON cl.id = c.client_id LEFT JOIN supply_points sp ON sp.id = c.supply_point_id
        WHERE cl.assigned_agent_id = ? AND c.status IN ('ATTIVO','SCADUTO') AND c.expiry_date BETWEEN ? AND ? AND ${NOT_RENEWED}
       UNION ALL
       SELECT 'DOC', cl.id, cl.id, cl.display_name, CASE WHEN cl.client_type = 'PRIVATE' THEN cl.doc_scadenza ELSE COALESCE(cl.rapp_doc_scadenza, cl.doc_scadenza) END, NULL, NULL, NULL
         FROM clients cl WHERE cl.assigned_agent_id = ? AND CASE WHEN cl.client_type = 'PRIVATE' THEN cl.doc_scadenza ELSE COALESCE(cl.rapp_doc_scadenza, cl.doc_scadenza) END BETWEEN ? AND ?
       ORDER BY expiry, client`
    )
    .all(agentId, today, until, renewed, agentId, today, until) as Array<{ kind: Item['kind']; id: number; clientId: number; client: string; expiry: string; commodity: string | null; supplier: string | null; code: string | null }>;
  const told = sqlite.prepare('SELECT 1 FROM deadline_notices WHERE user_id = ? AND kind = ? AND ref_id = ? AND expiry_date = ? AND stage = ?');
  const stage = (expiry: string) => (expiry <= in30 ? 30 : expiry <= in60 ? 60 : 120) as Item['stage'];
  // Solo mandati e documenti dell'agente: chi li gestisce per tutti li vede in Oggi
  const own: Item[] = [
    ...endingMandates(agentId, until).filter((m) => m.endDate >= today)
      .map((m): Item => ({ kind: 'MANDATE', id: m.id, path: '/fornitori/mandati', client: m.label, expiry: m.endDate, stage: stage(m.endDate), what: 'Fine del mandato' })),
    ...endingRecordFiles(agentId, until).filter((f) => f.expiryDate >= today)
      .map((f): Item => ({ kind: 'FILE', id: f.id, path: RECORD_PAGE[f.kind](f.ownerId), client: f.owner, expiry: f.expiryDate, stage: stage(f.expiryDate), what: `Documento: ${f.name}` }))
  ];
  return [...rows
    .map((r): Item => ({
      kind: r.kind, id: r.id, path: `/clienti/${r.clientId}`, client: r.client, expiry: r.expiry, stage: stage(r.expiry),
      what: r.kind === 'DOC' ? "Documento d'identità" : [r.commodity === 'GAS' ? 'Gas' : r.commodity === 'LUCE' ? 'Luce' : r.commodity, r.supplier, r.code].filter(Boolean).join(' · ')
    })), ...own].sort((a, b) => a.expiry.localeCompare(b.expiry))
    .filter((i) => !told.get(agentId, i.kind, i.id, i.expiry, i.stage));
}

function agentsWithItems(): Array<{ agent: Agent; items: Item[] }> {
  const agents = sqlite.prepare("SELECT id, full_name as name, COALESCE(email, '') as email FROM users WHERE active = 1 ORDER BY full_name").all() as unknown as Agent[];
  const renewed = JSON.stringify(renewedIds());
  return agents.map((agent) => ({ agent, items: pendingItems(agent.id, renewed) })).filter((x) => x.items.length > 0);
}

/** Quante scadenze riceverebbe ora ogni agente. */
export const reminderPreview = () => agentsWithItems().map(({ agent, items }) => ({ name: agent.name, hasEmail: Boolean(agent.email), items: items.length }));

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const itDate = (iso: string) => iso.slice(0, 10).split('-').reverse().join('/');

function compose(items: Item[], appUrl: string, orgName: string) {
  const base = appUrl.replace(/\/+$/, '');
  const groups = ([[30, 'Entro 30 giorni'], [60, 'Entro 60 giorni'], [120, 'Entro 120 giorni']] as const)
    .map(([stage, title]) => ({ title, items: items.filter((i) => i.stage === stage) })).filter((g) => g.items.length);
  const foot = `Avviso automatico di ${orgName}. Ogni scadenza è segnalata una volta a 120 giorni, una a 60 e una a 30.`;
  const text = [
    ...groups.flatMap((g) => [`${g.title}:`, ...g.items.map((i) => `- ${itDate(i.expiry)}  ${i.client} (${i.what})${base ? `  ${base}${i.path}` : ''}`), '']),
    foot
  ].join('\n');
  const cell = 'style="padding:4px 12px 4px 0;vertical-align:top"';
  const name = (i: Item) => (base ? `<a href="${esc(base + i.path)}">${esc(i.client)}</a>` : esc(i.client));
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#1e293b">${groups
    .map((g) => `<h3 style="margin:16px 0 4px">${g.title}</h3><table style="border-collapse:collapse;font-size:14px">${g.items
      .map((i) => `<tr><td ${cell}><b>${itDate(i.expiry)}</b></td><td ${cell}>${name(i)}</td><td ${cell}>${esc(i.what)}</td></tr>`).join('')}</table>`)
    .join('')}<p style="color:#64748b;font-size:12px">${esc(foot)}</p></div>`;
  return { subject: items.length === 1 ? '1 scadenza da seguire' : `${items.length} scadenze da seguire`, text, html };
}

/** Chi manda gli avvisi: il nome dell'organizzazione, o il programma finché non è scritto. */
const senderName = () => getSettings().orgName || 'Wattly';

let running = false;
export const sendingReminders = (): boolean => running;

/** Manda a ogni agente le scadenze nuove; una scadenza si segna come avvisata solo dopo l'invio riuscito. */
export async function sendReminders(trigger = 'manuale'): Promise<ReminderRun> {
  const run: ReminderRun = { at: new Date().toISOString(), ok: false, sent: 0, items: 0, withoutEmail: [], trigger };
  if (running) return { ...run, error: 'Invio già in corso' };
  running = true;
  try {
    const s = getMailSettings();
    if (!s.host || !s.from) throw new Error('Indicare server di posta e mittente');
    const orgName = senderName();
    const mail = transport(s);
    const mark = sqlite.prepare('INSERT OR IGNORE INTO deadline_notices (user_id, kind, ref_id, expiry_date, stage, sent_at) VALUES (?, ?, ?, ?, ?, ?)');
    try {
      for (const { agent, items } of agentsWithItems()) {
        if (!agent.email) { run.withoutEmail.push(agent.name); continue; }
        try {
          await mail.sendMail({ from: { name: orgName, address: s.from }, to: agent.email, ...compose(items, s.appUrl, orgName) });
        } catch (e) {
          run.error = readable(e).message;
          if ((e as { code?: string }).code === 'EENVELOPE') continue; // un indirizzo rifiutato non ferma gli altri
          break;
        }
        for (const i of items) mark.run(agent.id, i.kind, i.id, i.expiry, i.stage, new Date().toISOString());
        run.sent++;
        run.items += items.length;
      }
    } finally { mail.close(); }
    run.ok = !run.error;
  } catch (e) {
    run.error = (e as Error).message;
  } finally {
    running = false;
  }
  writeKey('_lastReminders', run);
  if (run.sent) console.log(`[Avvisi] ${run.sent} email inviate (${run.items} scadenze)`);
  return run;
}

/** Messaggio di prova con le impostazioni salvate. */
export async function sendTestMail(to: string) {
  const s = getMailSettings();
  if (!s.host || !s.from) throw new Error('Indicare server di posta e mittente');
  const mail = transport(s);
  const orgName = senderName();
  try {
    await mail.sendMail({ from: { name: orgName, address: s.from }, to, subject: 'Prova degli avvisi', text: `La posta è configurata: gli avvisi delle scadenze di ${orgName} possono partire.` });
  } catch (e) {
    throw readable(e);
  } finally { mail.close(); }
}

/** Ogni giorno dall'ora scelta; se il PC era spento parte appena il server è acceso. Dopo un errore riprova, al massimo una volta l'ora. */
let started = false;
export function startReminderScheduler() {
  if (started) return;
  started = true;
  const tick = async () => {
    try {
      const s = getMailSettings();
      if (!s.enabled || new Date().getHours() < s.hour || automaticsPaused()) return;
      const last = lastReminders();
      if (last && !last.ok && Date.now() - Date.parse(last.at) < 3600_000) return;
      if (last?.ok && localDayOf(last.at) === localDay()) return;
      await sendReminders('automatico');
    } catch (e) {
      console.error('[Avvisi]', (e as Error).message);
    }
  };
  setTimeout(() => void tick(), 90_000).unref();
  setInterval(() => void tick(), 10 * 60_000).unref();
}
