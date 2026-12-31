// Etichette dei clienti sul server: controllo di ciò che si scrive, voci già usate e azione su più clienti.
import { inTransaction, sqlite } from '../../db/connection.js';
import { assertClientAccess, canAccessAll, HttpError, type AuthUser } from '../../middleware/auth.js';
import { addTags, formatTags, hasTag, parseTags, removeTag, tagKey, tagsError } from '../../../../shared/src/client-tags.js';

/** Il testo da salvare per ciò che arriva da una pagina; vuoto diventa null. */
export function readClientTags(value: unknown): string | null {
  const tags = parseTags(value);
  const error = tagsError(tags);
  if (error) throw new HttpError(400, error, { field: 'tags' });
  return formatTags(tags);
}

/** Etichette dei soli clienti che `user` vede, con quanti le hanno. */
export function usedTags(user: AuthUser): Array<{ label: string; count: number }> {
  const all = canAccessAll(user);
  const rows = sqlite.prepare(`SELECT tags FROM clients WHERE tags IS NOT NULL ${all ? '' : 'AND assigned_agent_id = ?'} ORDER BY id`)
    .all(...(all ? [] : [user.id])) as Array<{ tags: string }>;
  const found = new Map<string, { label: string; count: number }>();
  for (const { tags } of rows) for (const label of parseTags(tags)) {
    const entry = found.get(tagKey(label));
    if (entry) entry.count++; else found.set(tagKey(label), { label, count: 1 });
  }
  return [...found.values()].sort((a, b) => a.label.localeCompare(b.label, 'it'));
}

/** Aggiunge o toglie un'etichetta ai clienti scelti: tutti o nessuno, e basta un cliente non accessibile per rifiutare. */
export async function bulkTag(user: AuthUser, body: Record<string, unknown>): Promise<{ updated: number; unchanged: number }> {
  const ids = Array.isArray(body.clientIds) ? [...new Set(body.clientIds.map(Number))] : [];
  if (!ids.length || ids.some((id) => !Number.isInteger(id) || id <= 0)) throw new HttpError(400, 'Nessun cliente indicato');
  if (ids.length > 5000) throw new HttpError(400, 'Troppi clienti in una sola volta (massimo 5000)');
  if (body.action !== 'add' && body.action !== 'remove') throw new HttpError(400, 'Azione non valida');
  const add = body.action === 'add';
  const labels = parseTags(body.tag);
  if (labels.length !== 1) throw new HttpError(400, 'Scrivi una sola etichetta, senza virgole', { field: 'tag' });
  const [tag] = labels;
  if (add) readClientTags(tag);
  for (const id of ids) if (!(await assertClientAccess(id, user))) throw new HttpError(404, 'Cliente non trovato o accesso negato');

  const read = sqlite.prepare('SELECT tags, display_name as name FROM clients WHERE id = ?');
  const write = sqlite.prepare('UPDATE clients SET tags = ?, updated_at = ? WHERE id = ?');
  const now = new Date().toISOString();
  let updated = 0;
  inTransaction(() => {
    for (const id of ids) {
      const row = read.get(id) as { tags: string | null; name: string };
      if (hasTag(row.tags, tag) === add) continue;
      const next = add ? addTags(row.tags, tag) : removeTag(row.tags, tag);
      const error = add ? tagsError(next) : null;
      if (error) throw new HttpError(400, `Cliente «${row.name}»: ${error}`);
      write.run(formatTags(next), now, id);
      updated++;
    }
  });
  return { updated, unchanged: ids.length - updated };
}
