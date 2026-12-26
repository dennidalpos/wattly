import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { BookOpen, Merge, Pencil, Plus, Trash2 } from 'lucide-react';
import { can } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { Button, buttonClass, CardHeader, cardClass, EmptyState, IconButton, PageSkeleton } from '../../components/ui';
import { SupplierLogo } from '../../components/suppliers/SupplierLogo';
import { MergePanel, SupplierContacts, SupplierPanel, useRemoveSupplier } from '../suppliers/forms';
import { useMandateData, type Supplier } from './data';
import { tr } from '../../i18n';

/** Mandati e portali → Fornitori: nome e recapiti di ognuno. Le regole restano in Vendita → Fornitori e regole. */
export function SuppliersPage() {
  const { user } = useAuth();
  const canManage = can(user, 'suppliers.manage');
  const { suppliers, loading, reload } = useMandateData();
  const [edit, setEdit] = useState<Supplier | 'new' | null>(null);
  const [merge, setMerge] = useState<Supplier | null>(null);
  const remove = useRemoveSupplier(() => void reload());
  const sorted = useMemo(() => [...suppliers].sort((a, b) => a.name.localeCompare(b.name, 'it')), [suppliers]);
  // Arrivo dalle regole di un fornitore: la sua riga è in vista e segnata
  const wanted = useSearchParams()[0].get('supplier');
  const wantedRow = useRef<HTMLLIElement>(null);
  useEffect(() => { if (!loading) wantedRow.current?.scrollIntoView({ block: 'center' }); }, [loading, wanted]);
  if (loading) return <PageSkeleton />;
  const add = <Button onClick={() => setEdit('new')} variant="primary"><Plus className="w-4 h-4" /> {tr('Nuovo fornitore')}</Button>;
  return (
    <div className={`${cardClass} text-xs`}>
      <CardHeader
        title={tr('Fornitori')}
        count={suppliers.length}
        info={tr('Elenco condiviso: un fornitore inserito da un agente è disponibile per tutti.')}
        actions={suppliers.length > 0 && add}
      />
      {suppliers.length === 0 ? <EmptyState title={tr('Nessun fornitore inserito.')} description={tr('Con chi lavori in modo diretto o tramite un\'agenzia.')} action={add} /> : (
        <ul className="divide-y divide-line">
          {sorted.map((s) => (
            <li key={s.id} ref={s.slug === wanted ? wantedRow : undefined} aria-current={s.slug === wanted ? 'true' : undefined}
              className={`px-4 py-3 flex flex-wrap items-center gap-x-3 gap-y-2 ${s.slug === wanted ? 'bg-sky-50 shadow-[inset_3px_0_0_var(--color-brand)]' : ''}`}>
              <SupplierLogo slug={s.slug} name={s.name} />
              <div className="min-w-0 flex-1 basis-52 space-y-1">
                <div className="font-semibold text-sm text-slate-900 break-words">{s.name}</div>
                <SupplierContacts s={s} />
                {s.notes && <div className="text-muted italic break-words">{s.notes}</div>}
              </div>
              <div className="flex items-center gap-1">
                <Link to={`/offerte/regole?supplier=${s.slug}`} aria-label={tr('Regole di {{name}}', { name: s.name })} className={buttonClass('secondary', 'xs')}><BookOpen className="w-3.5 h-3.5" aria-hidden="true" /> {tr('Regole')}</Link>
                {canManage && <IconButton onClick={() => setEdit(s)} title={tr('Modifica')} label={tr('Modifica {{label}}', { label: s.name })}><Pencil className="w-4 h-4" /></IconButton>}
                {canManage && suppliers.length > 1 && <IconButton onClick={() => setMerge(s)} title={tr('Unisci a un altro fornitore')} label={tr('Unisci {{label}} a un altro fornitore', { label: s.name })}><Merge className="w-4 h-4" /></IconButton>}
                {s.canDelete && <IconButton onClick={() => void remove(s)} title={tr('Elimina')} label={tr('Elimina {{label}}', { label: s.name })} danger><Trash2 className="w-4 h-4" /></IconButton>}
              </div>
            </li>
          ))}
        </ul>
      )}
      {edit && <SupplierPanel key={edit === 'new' ? 'new' : edit.id} s={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={() => void reload()} />}
      {merge && <MergePanel key={merge.id} s={merge} others={sorted.filter((x) => x.id !== merge.id)} onClose={() => setMerge(null)} onSaved={() => void reload()} />}
    </div>
  );
}
