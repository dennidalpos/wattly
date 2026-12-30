/**
 * Che cosa dicono i gruppi di un file da importare (la forma è in module-export.ts), controllato: tipi, lunghezze e quantità. Di ogni voce passano
 * solo i campi conosciuti, copiati uno per uno in un oggetto nuovo: una chiave come `__proto__` non arriva da nessuna parte.
 */
import { defaultSupplierRules } from '../suppliers/mandates.js';
import { z } from 'zod';
import { HttpError } from '../../middleware/auth.js';
import { ID_RE, SUPPLIER_SLUG_RE, wrongRule } from '../../plugins/loader.js';
import { isWebAddress } from '../../../../shared/src/validators.js';
import { isRuleSource, OTHER_RULE_KEYS, readRuleValue, RULE_FIELD_OF, type RuleDifferences } from '../../../../shared/src/supplier-rule-fields.js';
import { LINK_ONLY, loginSite } from '../portals/portal-accounts.js';
import { TO_COMPLETE } from '../portals/module-portals.js';
import { isLogo, LOGO_ORIGINS } from '../suppliers/supplier-logos.js';
import { LOGO_MAX_BYTES } from '../system/settings.js';
import type { GroupId } from './module-export.js';
import type { ModuleFile } from './module-reader.js';
import { damaged } from './zip-reader.js';

type Rules = Record<string, unknown>;

const text = (max: number) => z.string().max(max);
const some = (max: number) => text(max).nullable().default(null);
const named = (max: number) => text(max).refine((s) => s.trim() !== '');
/** Giorno, da solo o con l'ora, com'è nelle colonne. */
const stamp = text(40).regex(/^\d{4}-\d{2}-\d{2}/);
const flag = z.number().int().min(0).max(1);
const amount = z.number().min(-1e9).max(1e9).nullable().default(null);
const entry = z.string().regex(/^file\/\d{6}$/).nullable().default(null);
const portal = z.object({ n: z.number().int().min(1).max(1000), adapter: z.string().regex(ID_RE).refine((a) => a !== LINK_ONLY) });
const agent = z.object({ name: some(200), email: some(200) });

// ---- Regole ----

const badRule = (slug: string, k: string) => new HttpError(400, `Questo modulo non si può importare: le regole di «${slug}» hanno una voce che non va bene (${k})`);

/** Regole intere, con gli stessi controlli di quelle portate dal programma di un modulo. */
function fullRules(slug: string, raw: Rules): Rules {
  const bad = wrongRule(raw);
  if (bad) throw badRule(slug, bad);
  const out: Rules = {};
  for (const [k, field] of RULE_FIELD_OF) {
    const v = Object.hasOwn(raw, k) ? readRuleValue(field, raw[k]) : undefined;
    if (v !== undefined) out[k] = v;
  }
  for (const k of OTHER_RULE_KEYS) {
    if (!Object.hasOwn(raw, k)) continue;
    if (k !== 'sources') { if (typeof raw[k] === 'boolean') out[k] = raw[k]; continue; }
    out[k] = (raw[k] as unknown[]).slice(0, 500).filter(isRuleSource).map((s) => ({ file: s.file.slice(0, 300), docDate: s.docDate, readAt: s.readAt }));
  }
  return out;
}
/** Regole scritte sul fornitore: anche nessuna, e allora clienti e operazioni non ci sono. */
function supplierRules(slug: string, raw: Rules): Rules {
  const out = fullRules(slug, { ...defaultSupplierRules('', ''), ...raw });
  return Object.fromEntries(Object.entries(out).filter(([k]) => Object.hasOwn(raw, k)));
}
/** Solo alcune voci: quelle cambiate a mano o fissate per un'agenzia. Null = voce vuota. */
function someRules(slug: string, raw: Rules): RuleDifferences {
  const out: RuleDifferences = {};
  for (const [k, field] of RULE_FIELD_OF) {
    if (!Object.hasOwn(raw, k)) continue;
    const v = raw[k] === null ? null : readRuleValue(field, raw[k]);
    if (v === null && raw[k] !== null) throw badRule(slug, k);
    out[k] = v ?? null;
  }
  return out;
}
const rules = z.custom<Rules>((x) => Boolean(x) && typeof x === 'object' && !Array.isArray(x));

/** Come quando si salva un logo: tipo ricavato dall'immagine, al massimo 512 KB. Senza immagine può esserci solo quello del portale, tolto a mano. */
const logo = z.object({
  origin: z.enum(LOGO_ORIGINS), source: some(400).transform((s) => (s && /^https:\/\/\S{4,300}$/.test(s) ? s : null)),
  data: text(LOGO_MAX_BYTES * 2).regex(/^[A-Za-z0-9+/]+={0,2}$/).refine((s) => isLogo(Buffer.from(s, 'base64'))).nullable()
}).refine((l) => l.data !== null || l.origin === 'PORTALE');

const supplier = z.object({
  slug: z.string().max(100).regex(SUPPLIER_SLUG_RE), name: named(200), category: text(40), priority_rank: z.number().int().min(0).max(100_000), is_active_mandate: flag, notes: some(20_000), rules,
  // `hand` = voci cambiate a mano, nei file fatti quando le regole del modulo erano scritte sul fornitore: allora `rules` è una copia di quelle in vigore
  module: z.object({ module_id: text(40), rules, hand: rules.optional() }).nullable(),
  agencies: z.array(z.object({ agency: some(200), direct: flag, rules })).max(5000),
  zones: z.array(z.object({
    agency: some(200), direct: flag, rule_kind: named(40), comune_norm: some(200), comune_display: some(200), provincia: some(100), regione: some(100), cap: some(20), belfiore: some(20), remi_code: some(60),
    servizio_ee: flag.nullable(), societa_ee: some(200), servizio_gas: flag.nullable(), societa_gas: some(200), stato_zona: some(200), distributore: some(200), source_file: some(300)
  })).max(200_000),
  logos: z.array(logo).max(LOGO_ORIGINS.length).refine((list) => new Set(list.map((l) => l.origin)).size === list.length).default([])
}).transform((s) => ({
  ...s, rules: s.module?.hand ? {} : supplierRules(s.slug, s.rules), agencies: s.agencies.map((a) => ({ ...a, rules: someRules(s.slug, a.rules) })),
  module: s.module && { module_id: s.module.module_id, rules: fullRules(s.slug, s.module.rules), hand: someRules(s.slug, s.module.hand ?? {}) }
}));

// ---- Documenti, impostazioni, righe lette, accesso ----

const document = z.object({
  portal: portal.nullable(), supplier_label: text(300), supplier_slug: some(100), folder_path: text(1000), file_name: named(400), category: text(60), file_type: some(20),
  size_kb: z.number().min(0).max(1e9), updated_date: some(40), created_date: some(40), expiry_date: some(40), offer_status: text(40),
  // Un indirizzo che non è di una pagina web non si può aprire: il documento resta, il collegamento no
  box_url: some(3000).transform((u) => (isWebAddress(u) ? u : null)), remote_file_id: some(300), synced_at: stamp, removed_at: some(40), file: entry
});

/** Il percorso di una pagina del portale può essere un indirizzo intero, ma sempre di un sito. */
const page = text(1000).refine((p) => { try { return /^https?:$/.test(new URL(p || '/', 'https://portale.example.com').protocol); } catch { return false; } });
const config = z.object({ loginPath: page, contractPages: z.array(page).max(100), plansPage: page, documentsPage: page, documentSections: z.array(text(300)).max(500) }).partial();
const portalInfo = z.object({
  portal, name: text(200).refine((n) => n.trim().length >= 2), base_url: text(500).refine((u) => u === TO_COMPLETE || isWebAddress(u)), active: flag, config,
  schedule: z.object({ enabled: z.boolean(), hour: z.number().int().min(0).max(23) }), agencies: z.array(text(200)).max(1000)
}).refine((p) => p.base_url === TO_COMPLETE || isWebAddress(loginSite({ base_url: p.base_url, config_json: JSON.stringify(p.config) })));

const plan = z.object({
  portal, agent, gestore: text(300), profilo: some(300), tipologia: some(300), offerta: some(1000), livello: some(300), importo: amount, importo_text: some(1000), synced_at: stamp, file: entry
});
const line = z.object({
  portal, agent, line_key: named(3000), source_page: some(1000), contract_code: some(200), data_contratto: some(60), data_inserimento: some(60), ragione_sociale: some(500), cf_piva: some(60), gestore: some(300),
  profilo: some(300), tipologia: some(300), offerta: some(1000), pod_pdr: some(100), potenza: some(100), stato: some(500), note: some(20_000), esito_partner: some(2000), provvigione: amount, data_pagamento: some(60),
  first_seen_at: stamp, last_seen_at: stamp, status_changed_at: some(40), previous_stato: some(500), paid_before_reversal: amount, checked_at: some(40), linked: flag.default(0)
});
const account = z.object({ portal, agent: agent.nullable().optional().default(null), site: text(500), username: named(300), auto_sync: flag, password: text(1000).nullable() });

const GROUPS = {
  regole: z.object({ suppliers: z.array(supplier).max(5000) }),
  documenti: z.object({ documents: z.array(document).max(100_000) }),
  impostazioni: z.object({ portals: z.array(portalInfo).max(1000), plans: z.array(plan).max(200_000) }),
  pratiche: z.object({ rows: z.array(line).max(500_000) }),
  accesso: z.object({ accounts: z.array(account).max(1000) })
} satisfies Record<GroupId, z.ZodType>;

export type ModuleContent = { [K in GroupId]?: z.output<(typeof GROUPS)[K]> };
export type FileSupplier = z.output<typeof supplier>;
export type FileDocument = z.output<typeof document>;
export type FilePortal = z.output<typeof portalInfo>;
export type FileLine = z.output<typeof line>;
type PortalRef = z.output<typeof portal>;
export type FileAgent = z.output<typeof agent>;

/** Un agente nel file non ha un numero: lo dicono il nome e l'email. */
export const agentKey = (a: FileAgent): string => JSON.stringify([a.name, a.email]);

/** Controlla tutti i gruppi. Si ferma alla prima cosa che non va: di un file sbagliato non si importa niente. */
export function readContent(file: ModuleFile): ModuleContent {
  const read = <K extends GroupId>(g: K): ModuleContent[K] => {
    if (!file.groups.has(g)) return undefined;
    const r = GROUPS[g].safeParse(file.groups.get(g));
    if (!r.success) {
      console.error(`[Moduli] File da importare, ${g}.json:`, r.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.code}`).join('; '));
      throw damaged(`${g}.json`);
    }
    return r.data as ModuleContent[K];
  };
  const content: ModuleContent = { regole: read('regole'), documenti: read('documenti'), impostazioni: read('impostazioni'), pratiche: read('pratiche'), accesso: read('accesso') };

  const slugs = content.regole?.suppliers.map((s) => s.slug) ?? [];
  if (new Set(slugs).size !== slugs.length) throw damaged('fornitore doppio');
  const portals = content.impostazioni?.portals.map((p) => p.portal.n) ?? [];
  if (new Set(portals).size !== portals.length) throw damaged('portale doppio');
  const adapters = new Map<number, string>();
  for (const { n, adapter } of portalRefs(content)) if (adapters.get(n) !== undefined && adapters.get(n) !== adapter) throw damaged('portale'); else adapters.set(n, adapter);
  const seen = new Set<string>();
  for (const r of content.pratiche?.rows ?? []) {
    const key = JSON.stringify([r.portal.n, agentKey(r.agent), r.line_key]);
    if (seen.has(key)) throw damaged('riga doppia');
    seen.add(key);
  }
  for (const r of [...(content.documenti?.documents ?? []), ...(content.impostazioni?.plans ?? [])]) if (r.file && !file.hashes.has(r.file)) throw damaged('file mancante');
  return content;
}

/** Portali nominati nei gruppi, anche più volte. */
export const portalRefs = (c: ModuleContent): PortalRef[] => [
  ...(c.impostazioni?.portals ?? []), ...(c.documenti?.documents ?? []), ...(c.impostazioni?.plans ?? []), ...(c.pratiche?.rows ?? []), ...(c.accesso?.accounts ?? [])
].flatMap((x) => (x.portal ? [x.portal] : []));
