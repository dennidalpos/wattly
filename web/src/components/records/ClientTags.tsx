import { useCallback, useEffect, useId, useState } from 'react';
import { Tag, X } from 'lucide-react';
import { addTags, formatTags, parseTags, removeTag, tagsError } from '@shared/client-tags';
import { api } from '../../api/client';
import { tr } from '../../i18n';
import { countClients } from '../../lib/format';
import { Button, Field, Input, useToast } from '../ui';

/** Etichette già usate sui clienti che si vedono. Senza risposta restano solo quelle scritte a mano. */
function useUsedTags(): [string[], () => void] {
  const [used, setUsed] = useState<string[]>([]);
  const refresh = useCallback(() => {
    api<{ tags: Array<{ label: string }> }>('/api/clients/tags').then((r) => setUsed(r.tags.map((t) => t.label))).catch(() => {});
  }, []);
  useEffect(refresh, [refresh]);
  return [used, refresh];
}

/** Etichette in sola lettura. */
export function TagChips({ value }: { value: unknown }) {
  const tags = parseTags(value);
  if (!tags.length) return null;
  return (
    <span className="inline-flex flex-wrap gap-1" role="list" aria-label={tr('Etichette')}>
      {tags.map((t) => <span key={t} role="listitem" className="px-1.5 py-0.5 rounded-md border border-line bg-slate-100 text-[11px] font-medium text-slate-700 break-all">{t}</span>)}
    </span>
  );
}

/** Campo della scheda cliente: Invio o virgola aggiungono, Cancella a campo vuoto toglie l'ultima. */
export function TagInput({ value, onChange }: { value: unknown; onChange: (v: string | null) => void }) {
  const toast = useToast();
  const listId = useId();
  const [draft, setDraft] = useState('');
  const [used] = useUsedTags();
  const tags = parseTags(value);
  const commit = (text: string) => {
    const next = addTags(tags, text);
    if (next.length === tags.length) { setDraft(''); return; }
    // Ciò che non si può aggiungere resta scritto, da correggere
    const error = tagsError(next);
    if (error) { toast.error(error); setDraft(text); return; }
    setDraft('');
    onChange(formatTags(next));
  };
  return (
    <div className="border-t border-line p-4 space-y-2">
      <Field label={tr('Etichette')} hint={tr('Invio o virgola per aggiungere')}>
        <Input
          list={listId} value={draft} autoComplete="off" placeholder={tr('Nuova etichetta')}
          onChange={(e) => (/[,;]/.test(e.target.value) ? commit(e.target.value) : setDraft(e.target.value))}
          // Uscendo dal campo il testo scritto non si perde: «Salva» compare e lo salva
          onBlur={() => commit(draft)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); commit(draft); }
            else if (e.key === 'Backspace' && !draft && tags.length) onChange(formatTags(tags.slice(0, -1)));
          }}
        />
      </Field>
      <datalist id={listId}>{used.filter((u) => addTags(tags, u).length > tags.length).map((u) => <option key={u} value={u} />)}</datalist>
      {tags.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label={tr('Etichette')}>
          {tags.map((t) => (
            <li key={t}>
              <button type="button" onClick={() => onChange(formatTags(removeTag(tags, t)))} aria-label={tr('Togli l\'etichetta {{tag}}', { tag: t })}
                className="inline-flex items-center gap-1 pl-2.5 pr-1.5 py-1 rounded-md border border-brand/40 bg-sky-100 text-brand-strong text-xs font-medium hover:border-brand cursor-pointer break-all text-left">
                {t} <X className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Aggiunge o toglie un'etichetta ai clienti scelti con le caselle. */
export function BulkTags({ ids, onDone, clear }: { ids: number[]; onDone: () => void | Promise<void>; clear: () => void }) {
  const toast = useToast();
  const listId = useId();
  const [tag, setTag] = useState('');
  const [busy, setBusy] = useState(false);
  const [used] = useUsedTags();
  const run = async (action: 'add' | 'remove') => {
    setBusy(true);
    try {
      const r = await api<{ updated: number; unchanged: number }>('/api/clients/bulk-tags', { method: 'POST', body: JSON.stringify({ clientIds: ids, tag, action }) });
      const done = action === 'add' ? tr('Etichetta aggiunta a {{clients}}.', { clients: countClients(r.updated) }) : tr('Etichetta tolta a {{clients}}.', { clients: countClients(r.updated) });
      const same = !r.unchanged ? '' : ` ${action === 'add' ? (r.unchanged === 1 ? tr('1 l\'aveva già.') : tr('{{n}} l\'avevano già.', { n: r.unchanged })) : r.unchanged === 1 ? tr('1 non l\'aveva.') : tr('{{n}} non l\'avevano.', { n: r.unchanged })}`;
      toast.success(done + same);
      clear();
      await onDone();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Input list={listId} value={tag} onChange={(e) => setTag(e.target.value)} aria-label={tr('Etichetta per i clienti scelti')} placeholder={tr('Etichetta')} autoComplete="off" className="w-44" />
      <datalist id={listId}>{used.map((u) => <option key={u} value={u} />)}</datalist>
      <Button size="sm" disabled={busy || !tag.trim()} onClick={() => void run('add')}><Tag className="w-3.5 h-3.5" aria-hidden="true" /> {tr('Aggiungi etichetta')}</Button>
      <Button size="sm" disabled={busy || !tag.trim()} onClick={() => void run('remove')}><X className="w-3.5 h-3.5" aria-hidden="true" /> {tr('Togli etichetta')}</Button>
    </>
  );
}
