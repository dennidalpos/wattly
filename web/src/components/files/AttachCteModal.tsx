import { useEffect, useState } from 'react';
import { FileText, Upload, X } from 'lucide-react';
import { formatStandardMediaName } from '@shared/media-naming';
import { api } from '../../api/client';
import { Button, Checkbox, Dialog, Field, IconButton, Input, Select, useToast } from '../ui';
import { fmtDate } from '../../lib/format';
import { useLatest } from '../../lib/useLatest';
import { tr } from '../../i18n';

interface CteOption {
  id: number;
  fileName: string;
  folderPath: string;
  supplierLabel: string;
  expiryDate: string | null;
  sourceLabel: string;
  hasLocalFile: boolean;
}

/** Modale per allegare una CTE (da moduli Evergreen / archivio oppure caricandola manualmente). */
export function AttachCteModal({
  clientId,
  contractId,
  supplyPointId,
  suppliers,
  defaultSupplierId,
  onDone,
  onClose
}: {
  clientId: number;
  contractId?: number | null;
  supplyPointId?: number | null;
  suppliers: Array<{ id: number; name: string }>;
  defaultSupplierId?: number | null;
  onDone: () => Promise<void> | void;
  onClose: () => void;
}) {
  const toast = useToast();
  const [tab, setTab] = useState<'archivio' | 'manuale'>('archivio');
  const [supplierId, setSupplierId] = useState(defaultSupplierId ? String(defaultSupplierId) : '');
  const [options, setOptions] = useState<CteOption[]>([]);
  const [loadingOpts, setLoadingOpts] = useState(false);
  const [selectedId, setSelectedId] = useState('');
  const [category, setCategory] = useState<'CTE_PRECOMPILATA' | 'CTE_FIRMATA'>('CTE_PRECOMPILATA');
  const [autoPrefill, setAutoPrefill] = useState(true);
  const [file, setFile] = useState<File | null>(null);
  const [customLabel, setCustomLabel] = useState('');
  const [busy, setBusy] = useState(false);

  const start = useLatest();
  useEffect(() => {
    const isLast = start();
    setLoadingOpts(true);
    setSelectedId('');
    const qs = supplierId ? `?supplierId=${encodeURIComponent(supplierId)}` : '';
    api<{ options: CteOption[] }>(`/api/modulistica/cte-options${qs}`)
      .then((r) => { if (isLast()) setOptions(r.options.filter((o) => o.hasLocalFile)); })
      .catch(() => { if (isLast()) setOptions([]); })
      .finally(() => { if (isLast()) setLoadingOpts(false); });
  }, [supplierId, start]);

  const attachFromArchive = async () => {
    if (!selectedId) { toast.error(tr('Scegli prima una CTE.')); return; }
    setBusy(true);
    try {
      const res = await api<{ filledCount: number }>(`/api/media/client/${clientId}/attach-modulistica`, {
        method: 'POST',
        body: JSON.stringify({
          modulisticaItemId: Number(selectedId),
          contractId: contractId ?? null,
          supplyPointId: supplyPointId ?? null,
          category,
          autoPrefill: category === 'CTE_PRECOMPILATA' && autoPrefill
        })
      });
      toast.success(
        res.filledCount > 0
          ? tr('CTE allegata alla pratica ({{n}} campi auto-compilati).', { n: res.filledCount })
          : tr('Copia storica della CTE allegata alla pratica.')
      );
      await onDone();
      onClose();
    } catch (e) {
      toast.error(tr('CTE non allegata: {{message}}', { message: (e as Error).message }));
    } finally {
      setBusy(false);
    }
  };

  const uploadManual = async () => {
    if (!file) { toast.error(tr('Scegli un file PDF dal PC.')); return; }
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('clientId', String(clientId));
      fd.append('category', category);
      fd.append('customLabel', customLabel);
      fd.append('renameStandard', '1');
      if (category === 'CTE_FIRMATA') fd.append('autoReplacePending', '1');
      if (contractId) fd.append('contractId', String(contractId));
      if (supplyPointId) fd.append('supplyPointId', String(supplyPointId));
      fd.append('files', file);
      await api('/api/media/upload', { method: 'POST', body: fd });
      toast.success(category === 'CTE_FIRMATA' ? tr('CTE firmata caricata.') : tr('CTE da firmare caricata.'));
      await onDone();
      onClose();
    } catch (e) {
      toast.error(tr('Caricamento non riuscito: {{message}}', { message: (e as Error).message }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      onClose={onClose}
      aria-label={tr('Allega CTE')}
      className="m-auto w-[min(560px,calc(100vw-2rem))] p-0 rounded-lg border border-line bg-white shadow-2xl overflow-hidden backdrop:bg-black/60"
    >
      <div className="px-4 py-3 border-b border-line bg-head flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-semibold text-sm text-slate-900">
          <FileText className="w-4 h-4 text-brand" aria-hidden="true" />
          {tr('Allega CTE alla scheda / pratica')}
        </div>
        <IconButton label={tr('Chiudi')} onClick={onClose}><X className="w-4 h-4" /></IconButton>
      </div>

      <div className="p-4 space-y-4 text-xs">
        <div className="flex gap-2">
          <Button size="xs" variant={tab === 'archivio' ? 'primary' : 'secondary'} onClick={() => setTab('archivio')}>
            {tr('Da moduli / archivio (es. Evergreen)')}
          </Button>
          <Button size="xs" variant={tab === 'manuale' ? 'primary' : 'secondary'} onClick={() => setTab('manuale')}>
            {tr('Carica file dal PC')}
          </Button>
        </div>

        <Field label={tr('Stato documento')}>
          <Select value={category} onChange={(e) => setCategory(e.target.value as 'CTE_PRECOMPILATA' | 'CTE_FIRMATA')}>
            <option value="CTE_PRECOMPILATA">{tr('CTE da firmare (compilabile e scaricabile)')}</option>
            <option value="CTE_FIRMATA">{tr('CTE già firmata')}</option>
          </Select>
        </Field>

        {tab === 'archivio' ? (
          <div className="space-y-3">
            <Field label={tr('Fornitore')}>
              <Select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
                <option value="">{tr('Tutti i fornitori')}</option>
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
            </Field>
            <Field label={tr('Offerta CTE disponibile')}>
              <Select value={selectedId} onChange={(e) => setSelectedId(e.target.value)} disabled={loadingOpts}>
                <option value="">{loadingOpts ? tr('Caricamento…') : options.length === 0 ? tr('Nessuna CTE trovata') : tr('Scegli una CTE…')}</option>
                {options.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.supplierLabel} — {o.fileName}{o.expiryDate ? ` (${tr('scad. {{date}}', { date: fmtDate(o.expiryDate) })})` : ''} [{o.sourceLabel}]
                  </option>
                ))}
              </Select>
            </Field>
            {category === 'CTE_PRECOMPILATA' && (
              <Checkbox checked={autoPrefill} onChange={(e) => setAutoPrefill(e.target.checked)}>
                {tr('Precompila automaticamente i campi riconoscibili con i dati del cliente')}
              </Checkbox>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            <Field label={tr('Testo aggiuntivo nel nome file (facoltativo)')}>
              <Input
                value={customLabel}
                onChange={(e) => setCustomLabel(e.target.value)}
                placeholder={tr('Es. Offerta Fix 12 mesi')}
                maxLength={80}
              />
            </Field>
            <div className="rounded border border-line bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-700">
              {tr('Nome file archiviato:')}{' '}
              <code className="font-mono font-semibold text-slate-900">
                {formatStandardMediaName(category, customLabel, file?.name || 'offerta.pdf')}
              </code>
            </div>
            <label className="flex flex-col items-center justify-center rounded-md border border-dashed border-field bg-slate-50 px-4 py-6 cursor-pointer hover:bg-slate-100 focus-ring">
              <Upload className="w-5 h-5 text-muted mb-1" aria-hidden="true" />
              <span className="font-medium text-slate-700">{file ? file.name : tr('Scegli PDF della CTE…')}</span>
              <input type="file" accept=".pdf,application/pdf" className="sr-only" onChange={(e) => setFile(e.target.files?.[0] || null)} />
            </label>
          </div>
        )}
      </div>

      <div className="px-4 py-3 border-t border-line bg-slate-50 flex justify-end gap-2">
        <Button onClick={onClose} disabled={busy}>{tr('Annulla')}</Button>
        <Button
          variant="primary"
          loading={busy}
          onClick={() => void (tab === 'archivio' ? attachFromArchive() : uploadManual())}
        >
          {tr('Allega CTE')}
        </Button>
      </div>
    </Dialog>
  );
}
