import { useEffect, useState } from 'react';
import { AlertTriangle, ChevronLeft, ChevronRight, Download, Plus, Upload } from 'lucide-react';
import { api, can } from '../../api/client';
import { useJobRunner } from '../../api/jobs';
import { SourceLink } from '../../components/records/SourceLink';
import { Button, cardClass, EmptyState, Notice, SearchInput, Select, useToast } from '../../components/ui';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { useAuth } from '../../context/AuthContext';
import { tr } from '../../i18n';
import { fmtDate } from '../../lib/format';

type AutoUpdate = 'OFF' | 'WEEKLY' | 'MONTHLY';
interface CatalogRun {
  id: number;
  source: string;
  trigger: string;
  runAt: string;
  powerRows: number;
  gasRows: number;
  addedVats: number;
  removedVats: number;
  changedVats: number;
  status: string;
  error: string | null;
}
interface Seller {
  vat: string;
  name: string;
  address: string | null;
  site: string | null;
  contacts: string | null;
  power: boolean;
  gas: boolean;
  isNew: boolean;
  supplier: { id: number; slug: string; name: string; isActive: boolean; sure: boolean } | null;
  offers: { power: number; gas: number; dual: number; site: string | null; phone: string | null } | null;
}
interface CatalogResponse {
  files: Array<{ commodity: 'POWER' | 'GAS'; file: string; date: string | null; loadedAt: string; rows: number }>;
  results: Seller[];
  total: number;
  page: number;
  pageSize: 50 | 100 | 200;
  totalPages: number;
  counts: { all: number; power: number; gas: number; dual: number; added: number; notAdded: number; newCount: number; withOffers: number };
  offers: { date: string | null; loadedAt: string; sellers: number; unmatched: number } | null;
  autoUpdate: AutoUpdate;
  lastRun: CatalogRun | null;
}

/**
 * Scheda «Elenco ufficiale» a tutta larghezza (Livello 1: fonti autorevoli ARERA).
 * Paginazione reale 50/100/200, filtri, import singolo/in blocco e aggiornamento automatico opt-in.
 */
export function SupplierCatalogTab({
  openDivergences,
  onChanged,
  onOpenSupplier,
  onShowDivergences
}: {
  openDivergences: number;
  onChanged: () => void;
  onOpenSupplier: (slug: string) => void;
  onShowDivergences: () => void;
}) {
  const { user } = useAuth();
  const canManage = can(user, 'suppliers.manage');
  const toast = useToast();
  const confirm = useConfirm();
  const jobs = useJobRunner();

  const [q, setQ] = useState('');
  const [commodity, setCommodity] = useState<'ALL' | 'POWER' | 'GAS' | 'DUAL'>('ALL');
  const [status, setStatus] = useState<'ALL' | 'NOT_ADDED' | 'ADDED' | 'NEW'>('ALL');
  const [withOffers, setWithOffers] = useState(false);
  const [pageSize, setPageSize] = useState<50 | 100 | 200>(50);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [data, setData] = useState<CatalogResponse | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  /** Rilettura chiesta da un pulsante: passa sempre dalla ricerca di adesso, non da quella di quando si è premuto */
  const [version, setVersion] = useState(0);
  const reload = () => setVersion((v) => v + 1);

  useEffect(() => {
    let on = true;
    const t = setTimeout(async () => {
      try {
        const qs = new URLSearchParams({
          q,
          page: String(page),
          pageSize: String(pageSize),
          commodity,
          status,
          offers: withOffers ? '1' : ''
        });
        const found = await api<CatalogResponse>(`/api/supplier-catalog?${qs.toString()}`);
        if (!on) return;
        setData(found);
        setError('');
        if (found.page !== page) setPage(found.page);
      } catch (e) {
        if (on) setError((e as Error).message);
      }
    }, 180);
    return () => { on = false; clearTimeout(t); };
  }, [q, page, pageSize, commodity, status, withOffers, version]);

  const run = async (what: string, work: () => Promise<string>) => {
    setBusy(what);
    try {
      toast.success(await work());
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy('');
    }
  };

  const download = () => run('download', async () => {
    await jobs.run('/api/supplier-catalog/download', { method: 'POST' });
    setSelected(new Set());
    setPage(1);
    onChanged();
    reload();
    return tr('Elenco aggiornato.');
  });

  const downloadOffers = () => run('offers', async () => {
    await jobs.run('/api/supplier-catalog/offers/download', { method: 'POST' });
    reload();
    return tr('Offerte attive aggiornate.');
  });

  const upload = (list: FileList | null) => {
    if (!list?.length) return;
    const fd = new FormData();
    Array.from(list).forEach((f) => fd.append('files', f));
    void run('upload', async () => {
      await api('/api/supplier-catalog/upload', { method: 'POST', body: fd });
      setSelected(new Set());
      setPage(1);
      onChanged();
      reload();
      return tr('Elenco aggiornato.');
    });
  };

  const setAutoUpdate = (next: AutoUpdate) => run('settings', async () => {
    const r = await api<{ autoUpdate: AutoUpdate }>('/api/supplier-catalog/settings', {
      method: 'PUT',
      body: JSON.stringify({ autoUpdate: next })
    });
    setData((prev) => (prev ? { ...prev, autoUpdate: r.autoUpdate } : prev));
    return r.autoUpdate === 'OFF'
      ? tr('Aggiornamento automatico spento.')
      : r.autoUpdate === 'WEEKLY'
        ? tr('Aggiornamento automatico impostato ogni 7 giorni.')
        : tr('Aggiornamento automatico impostato ogni 30 giorni.');
  });

  const importVats = (vats: string[], isActive: boolean, label?: string) => run(label || 'bulk', async () => {
    const res = await api<{ created: Array<{ slug: string; name: string }>; skipped: string[] }>('/api/supplier-catalog/import', {
      method: 'POST',
      body: JSON.stringify({ vats, isActive })
    });
    // Gli altri già spuntati restano
    setSelected((prev) => new Set([...prev].filter((v) => !vats.includes(v))));
    onChanged();
    reload();
    if (res.created.length === 1) {
      return isActive
        ? tr('"{{name}}" aggiunto ai fornitori.', { name: res.created[0].name })
        : tr('"{{name}}" aggiunto come non trattato.', { name: res.created[0].name });
    }
    return tr('Aggiunti {{n}} fornitori.', { n: res.created.length });
  });

  const same = async (s: Seller) => {
    if (!s.supplier) return;
    if (!(await confirm({
      title: tr('È lo stesso fornitore?'),
      message: tr('"{{mine}}" viene collegato alla partita IVA {{vat}} di "{{name}}" e riceve i dati ufficiali mancanti o aggiornati.', { mine: s.supplier.name, vat: s.vat, name: s.name }),
      confirmLabel: tr('È lo stesso')
    }))) return;
    const { id } = s.supplier;
    void run(s.vat, async () => {
      await api('/api/supplier-catalog/divergences/apply', {
        method: 'POST',
        body: JSON.stringify({ supplierId: id, kind: 'UNLINKED_VAT' })
      });
      onChanged();
      reload();
      return tr('Fornitore collegato alla fonte ufficiale.');
    });
  };

  const selectable = (data?.results ?? []).filter((r) => !(r.supplier?.sure));
  const allPageSelected = selectable.length > 0 && selectable.every((r) => selected.has(r.vat));
  const toggleAllPage = () => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (allPageSelected) selectable.forEach((r) => next.delete(r.vat));
      else selectable.forEach((r) => next.add(r.vat));
      return next;
    });
  };
  const toggleOne = (vat: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(vat)) next.delete(vat);
      else next.add(vat);
      return next;
    });
  };

  const startIdx = data && data.total > 0 ? (data.page - 1) * data.pageSize + 1 : 0;
  const endIdx = data ? Math.min(data.page * data.pageSize, data.total) : 0;
  const label = (c: 'POWER' | 'GAS') => (c === 'POWER' ? tr('Luce') : tr('Gas'));

  const pager = data && data.total > 0 && (
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
      <span>{tr('Mostrando {{from}}–{{to}} di {{total}} venditori', { from: startIdx, to: endIdx, total: data.total })}</span>
      <div className="flex items-center gap-2">
        <Button size="xs" disabled={data.page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))} icon={<ChevronLeft className="w-3.5 h-3.5" />}>{tr('Precedente')}</Button>
        <span className="font-medium text-slate-700">{tr('Pagina {{page}} di {{total}}', { page: data.page, total: data.totalPages })}</span>
        <Button size="xs" disabled={data.page >= data.totalPages} onClick={() => setPage((p) => Math.min(data.totalPages, p + 1))}>
          {tr('Successiva')} <ChevronRight className="w-3.5 h-3.5" />
        </Button>
      </div>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className={`${cardClass} p-4 space-y-3 text-xs`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 className="font-semibold text-sm text-slate-900">{tr('Elenco ufficiale dei venditori (ARERA)')}</h2>
            {data && data.files.length > 0 ? (
              <p className="text-slate-700">
                {data.files.map((f) => tr('{{what}}: {{n}} venditori al {{date}}', { what: label(f.commodity), n: f.rows, date: fmtDate(f.date ?? f.loadedAt) })).join(' · ')}{' '}
                <SourceLink entry="elenco-venditori" />
              </p>
            ) : (
              <p className="text-muted">{tr('Fonte autorevole separata dai tuoi fornitori e dai moduli: non sovrascrive mai nulla in automatico.')}</p>
            )}
            {data?.lastRun && data.lastRun.status === 'OK' && (data.lastRun.addedVats > 0 || data.lastRun.removedVats > 0 || data.lastRun.changedVats > 0) && (
              <p className="text-muted">
                {tr('Ultimo aggiornamento: +{{added}} nuovi, {{removed}} rimossi, {{changed}} variati.', {
                  added: data.lastRun.addedVats,
                  removed: data.lastRun.removedVats,
                  changed: data.lastRun.changedVats
                })}
              </p>
            )}
            {data?.offers && (
              <p className="text-slate-700">
                {tr('Offerte attive: {{n}} venditori al {{date}}', { n: data.counts.withOffers, date: fmtDate(data.offers.date ?? data.offers.loadedAt) })}
                {data.offers.unmatched > 0 && <span className="text-muted"> {tr('({{n}} con offerte non sono nell\'elenco ARERA)', { n: data.offers.unmatched })}</span>}{' '}
                <SourceLink entry="offerte-venditori" />
              </p>
            )}
          </div>
          {canManage && (
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant={data?.files.length === 0 ? 'primary' : 'secondary'} loading={busy === 'download'} disabled={busy !== ''} onClick={() => void download()}>
                <Download className="w-3.5 h-3.5" /> {data?.files.length ? tr('Aggiorna da ARERA') : tr('Scarica da ARERA')}
              </Button>
              {Boolean(data?.files.length) && (
                <Button size="sm" loading={busy === 'offers'} disabled={busy !== ''} onClick={() => void downloadOffers()}>
                  <Download className="w-3.5 h-3.5" /> {data?.offers ? tr('Aggiorna le offerte attive') : tr('Scarica le offerte attive')}
                </Button>
              )}
              <label className={`inline-flex items-center gap-1 px-2 py-1 font-semibold text-brand underline cursor-pointer tap-link focus-ring ${busy ? 'pointer-events-none opacity-60' : ''}`}>
                <Upload className="w-3.5 h-3.5" aria-hidden="true" /> {tr('Carica i file a mano')}
                <input type="file" multiple accept=".zip,.xlsx" className="sr-only" disabled={busy !== ''} onChange={(e) => { upload(e.target.files); e.target.value = ''; }} />
              </label>
              <Select
                aria-label={tr('Aggiornamento automatico')}
                value={data?.autoUpdate ?? 'OFF'}
                disabled={busy !== ''}
                onChange={(e) => void setAutoUpdate(e.target.value as AutoUpdate)}
                className="w-auto"
              >
                <option value="OFF">{tr('Agg. automatico: Spento')}</option>
                <option value="WEEKLY">{tr('Agg. automatico: Ogni 7 giorni')}</option>
                <option value="MONTHLY">{tr('Agg. automatico: Ogni 30 giorni')}</option>
              </Select>
            </div>
          )}
        </div>
        {canManage && <p className="text-muted">{tr('Wattly si collega ad arera.it solo quando premi il pulsante o con l\'aggiornamento automatico attivo, e non invia nessun tuo dato.')}{Boolean(data?.files.length) && <> {tr('Le offerte attive arrivano da ilportaleofferte.it, solo quando premi il pulsante: circa 40 MB.')}</>}</p>}
        {openDivergences > 0 && (
          <Notice tone="warning" className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              {openDivergences === 1
                ? tr('1 fornitore configurato diverge dall\'elenco ufficiale.')
                : tr('{{n}} fornitori configurati divergono dall\'elenco ufficiale.', { n: openDivergences })}
            </span>
            <Button size="xs" onClick={onShowDivergences}>{tr('Mostra divergenze')}</Button>
          </Notice>
        )}
      </div>

      {error && <p role="alert" className="text-xs text-rose-700">{error}</p>}

      {data?.files.length === 0 && (
        <div className={cardClass}>
          <EmptyState
            title={tr('Elenco non ancora scaricato')}
            description={canManage ? tr('Scaricalo per consultare tutti i venditori italiani e aggiungerli con P.IVA, ragione sociale, sito web e abilitazioni.') : tr('Lo scarica chi gestisce i fornitori. Intanto puoi aggiungere un fornitore a mano.')}
          />
        </div>
      )}

      {data && data.files.length > 0 && (
        <div className={`${cardClass} overflow-hidden text-xs`}>
          <div className="p-3 border-b border-line bg-head space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <SearchInput
                className="flex-1 min-w-[14rem]"
                label={tr('Cerca per nome o partita IVA')}
                placeholder={tr('Cerca per nome o partita IVA')}
                value={q}
                onChange={(e) => { setQ(e.target.value); setPage(1); }}
              />
              <Select
                aria-label={tr('Fornitura')}
                value={commodity}
                onChange={(e) => { setCommodity(e.target.value as typeof commodity); setPage(1); }}
                className="w-auto"
              >
                <option value="ALL">{tr('Tutte ({{n}})', { n: data.counts.all })}</option>
                <option value="POWER">{tr('Luce ({{n}})', { n: data.counts.power })}</option>
                <option value="GAS">{tr('Gas ({{n}})', { n: data.counts.gas })}</option>
                <option value="DUAL">{tr('Luce e Gas ({{n}})', { n: data.counts.dual })}</option>
              </Select>
              <Select
                aria-label={tr('Stato nell\'app')}
                value={status}
                onChange={(e) => { setStatus(e.target.value as typeof status); setPage(1); }}
                className="w-auto"
              >
                <option value="ALL">{tr('Tutti i venditori')}</option>
                <option value="NOT_ADDED">{tr('Non aggiunti ({{n}})', { n: data.counts.notAdded })}</option>
                <option value="ADDED">{tr('Già in elenco ({{n}})', { n: data.counts.added })}</option>
                <option value="NEW">{tr('Nuovi ({{n}})', { n: data.counts.newCount })}</option>
              </Select>
              {data.offers && (
                <Select
                  aria-label={tr('Offerte attive')}
                  value={withOffers ? 'WITH' : 'ALL'}
                  onChange={(e) => { setWithOffers(e.target.value === 'WITH'); setPage(1); }}
                  className="w-auto"
                >
                  <option value="ALL">{tr('Con o senza offerte')}</option>
                  <option value="WITH">{tr('Con offerte attive ({{n}})', { n: data.counts.withOffers })}</option>
                </Select>
              )}
              <Select
                aria-label={tr('Risultati per pagina')}
                value={String(pageSize)}
                onChange={(e) => { setPageSize(Number(e.target.value) as 50 | 100 | 200); setPage(1); }}
                className="w-auto"
              >
                <option value="50">{tr('50 per pagina')}</option>
                <option value="100">{tr('100 per pagina')}</option>
                <option value="200">{tr('200 per pagina')}</option>
              </Select>
            </div>
            {pager}
          </div>

          {selected.size > 0 && (
            <div className="px-4 py-2 border-b border-line bg-sky-50 flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-sky-900">{tr('{{n}} selezionati', { n: selected.size })}</span>
              <div className="flex flex-wrap items-center gap-2">
                <Button size="xs" variant="primary" loading={busy === 'bulk-active'} disabled={busy !== ''} onClick={() => void importVats([...selected], true, 'bulk-active')}>
                  <Plus className="w-3.5 h-3.5" /> {tr('Aggiungi come attivi')}
                </Button>
                <Button size="xs" loading={busy === 'bulk-inactive'} disabled={busy !== ''} onClick={() => void importVats([...selected], false, 'bulk-inactive')}>
                  {tr('Aggiungi come non trattati')}
                </Button>
                <Button size="xs" onClick={() => setSelected(new Set())}>{tr('Deseleziona')}</Button>
              </div>
            </div>
          )}

          {data.results.length === 0 ? (
            <EmptyState
              title={tr('Nessun venditore con questo nome')}
              description={tr('L\'elenco riporta la ragione sociale, che può essere diversa dal marchio: prova con la partita IVA o azzera i filtri.')}
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-head border-b border-line text-muted">
                  <tr>
                    <th className="w-9 px-3 py-2">
                      <input type="checkbox" className="h-4 w-4 accent-brand rounded cursor-pointer" checked={allPageSelected} onChange={toggleAllPage} aria-label={tr('Seleziona tutti in questa pagina')} />
                    </th>
                    <th className="px-3 py-2 font-semibold">{tr('Ragione sociale')}</th>
                    <th className="px-3 py-2 font-semibold whitespace-nowrap">{tr('Partita IVA')}</th>
                    <th className="px-3 py-2 font-semibold whitespace-nowrap">{tr('Fornitura')}</th>
                    {data.offers && <th className="px-3 py-2 font-semibold whitespace-nowrap">{tr('Offerte attive')}</th>}
                    <th className="px-3 py-2 font-semibold text-right">{tr('Stato / Azione')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {data.results.map((s) => {
                    const checked = selected.has(s.vat);
                    const safeSite = s.site && /^https?:\/\/\S+$/i.test(s.site) ? s.site : null;
                    return (
                      <tr key={s.vat} className={checked ? 'bg-sky-50/60' : 'hover:bg-slate-50'}>
                        <td className="px-3 py-2.5 align-top">
                          <input
                            type="checkbox"
                            className="h-4 w-4 accent-brand rounded cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
                            checked={checked}
                            disabled={Boolean(s.supplier?.sure)}
                            onChange={() => toggleOne(s.vat)}
                            aria-label={tr('Seleziona {{name}}', { name: s.name })}
                          />
                        </td>
                        <td className="px-3 py-2.5 align-top">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-slate-900 break-words">{s.name}</span>
                            {s.isNew && <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[11px] font-semibold text-sky-900">{tr('Nuovo')}</span>}
                          </div>
                          {(s.address || safeSite || s.contacts) && (
                            <div className="mt-0.5 text-muted break-words flex flex-wrap gap-x-3 gap-y-0.5">
                              {s.address && <span>{s.address}</span>}
                              {safeSite && (
                                <a href={safeSite} target="_blank" rel="noopener noreferrer" className="text-brand hover:underline">
                                  {safeSite.replace(/^https?:\/\//i, '').replace(/\/$/, '')}
                                </a>
                              )}
                              {s.contacts && <span>{s.contacts}</span>}
                            </div>
                          )}
                          {s.supplier && !s.supplier.sure && (
                            <div className="mt-1 text-amber-800">{tr('Hai già "{{name}}", senza partita IVA.', { name: s.supplier.name })}</div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 align-top font-mono text-slate-700 whitespace-nowrap">{s.vat}</td>
                        <td className="px-3 py-2.5 align-top whitespace-nowrap">
                          <div className="flex flex-wrap gap-1">
                            {s.power && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-900">{tr('Luce')}</span>}
                            {s.gas && <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[11px] font-semibold text-sky-900">{tr('Gas')}</span>}
                          </div>
                        </td>
                        {data.offers && (
                          <td className="px-3 py-2.5 align-top">
                            {s.offers ? (
                              <>
                                <div className="text-slate-900 whitespace-nowrap">
                                  {[s.offers.power && tr('Luce {{n}}', { n: s.offers.power }), s.offers.gas && tr('Gas {{n}}', { n: s.offers.gas }), s.offers.dual && tr('Dual {{n}}', { n: s.offers.dual })].filter(Boolean).join(' · ')}
                                </div>
                                {(s.offers.site || s.offers.phone) && (
                                  <div className="mt-0.5 text-muted break-words flex flex-wrap gap-x-3 gap-y-0.5">
                                    {s.offers.site && (
                                      <a href={s.offers.site} target="_blank" rel="noopener noreferrer" className="text-brand hover:underline break-all">
                                        {s.offers.site.replace(/^https?:\/\//i, '').replace(/\/$/, '')}
                                      </a>
                                    )}
                                    {s.offers.phone && <span>{s.offers.phone}</span>}
                                  </div>
                                )}
                              </>
                            ) : <span className="text-muted">{tr('Nessuna')}</span>}
                          </td>
                        )}
                        <td className="px-3 py-2.5 align-top text-right whitespace-nowrap">
                          {s.supplier?.sure ? (
                            <div className="inline-flex items-center gap-2">
                              <span className={`rounded px-2 py-0.5 font-semibold ${s.supplier.isActive ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-700'}`}>
                                {s.supplier.isActive ? tr('Già presente') : tr('Non trattato')}
                              </span>
                              <Button size="xs" onClick={() => onOpenSupplier(s.supplier!.slug)}>{tr('Apri scheda')}</Button>
                            </div>
                          ) : s.supplier ? (
                            canManage && <Button size="xs" loading={busy === s.vat} disabled={busy !== ''} onClick={() => void same(s)}>{tr('È lo stesso')}</Button>
                          ) : (
                            <div className="inline-flex items-center gap-1.5">
                              <Button size="xs" aria-label={tr('Aggiungi {{name}}', { name: s.name })} loading={busy === s.vat} disabled={busy !== ''} onClick={() => void importVats([s.vat], true, s.vat)}>{tr('Aggiungi')}</Button>
                              <Button size="xs" loading={busy === `${s.vat}-off`} disabled={busy !== ''} onClick={() => void importVats([s.vat], false, `${s.vat}-off`)}>{tr('Non trattato')}</Button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {data.totalPages > 1 && <div className="p-3 border-t border-line bg-head">{pager}</div>}
        </div>
      )}
    </div>
  );
}
