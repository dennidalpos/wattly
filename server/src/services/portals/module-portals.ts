/**
 * Portali portati dai moduli: all'avvio ogni modulo in funzione ha il suo. Se non c'è si registra; se ce ne sono già, di prima dei moduli o di un
 * altro modulo dello stesso tipo, diventano tutti suoi e restano com'erano, con accessi, password, orari, percorsi, agenzie e righe.
 * A modulo spento non cambia niente.
 */
import { inTransaction, sqlite } from '../../db/connection.js';
import { isWebAddress } from '../../../../shared/src/validators.js';
import type { ActiveModule } from '../../plugins/index.js';
import { reportFailure } from '../../plugins/loader.js';

/** Portale senza indirizzo: come quello proposto dalle versioni di prima, la pagina lo mostra da completare. */
export const TO_COMPLETE = 'https://';

/** Lo slug è unico anche rispetto alle righe che non si vedono. */
export function freeSlug(name: string, adapter: string): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || adapter;
  const taken = sqlite.prepare('SELECT 1 FROM portals WHERE slug = ?');
  let slug = base;
  for (let n = 2; taken.get(slug); n++) slug = `${base}-${n}`;
  return slug;
}

export function applyModulePortals(modules: ActiveModule[]): void {
  for (const m of modules) {
    if (!m.plugin.portal) continue;
    const { adapter, site } = m.plugin.portal;
    // Un errore su un portale non ferma l'avvio né gli altri moduli
    try { inTransaction(() => applyOne(m, adapter, site)); } catch (e) {
      console.error(`[Moduli] ${m.id}: portale non registrato`, e);
      reportFailure(m.id, `Portale di questo modulo non registrato: ${String((e as Error)?.message ?? e).slice(0, 300)}`);
    }
  }
}

function applyOne(m: ActiveModule, adapter: string, site?: { name: string; url: string }): void {
  const now = new Date().toISOString();
  const address = site?.url.trim().replace(/\/$/, '');
  const found = sqlite.prepare('SELECT id, base_url as url, module_id as moduleId FROM portals WHERE adapter = ?').all(adapter) as Array<{ id: number; url: string; moduleId: string | null }>;
  if (!found.length) {
    const name = site?.name.trim() ?? m.name;
    sqlite.prepare("INSERT INTO portals (slug, name, base_url, adapter, config_json, active, module_id, created_at, updated_at) VALUES (?, ?, ?, ?, '{}', 1, ?, ?, ?)")
      .run(freeSlug(name, adapter), name, address ?? TO_COMPLETE, adapter, m.id, now, now);
    return;
  }
  for (const p of found) {
    if (p.moduleId !== m.id) sqlite.prepare('UPDATE portals SET module_id = ? WHERE id = ?').run(m.id, p.id);
    if (address && !isWebAddress(p.url)) sqlite.prepare('UPDATE portals SET base_url = ?, updated_at = ? WHERE id = ?').run(address, now, p.id);
  }
}
