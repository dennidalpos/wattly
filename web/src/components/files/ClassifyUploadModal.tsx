import { useMemo, useRef, useState } from 'react';
import { FileText, Upload, X } from 'lucide-react';
import { extractCustomSuffix, formatStandardMediaName, MEDIA_CATEGORIES, PENDING_CATEGORY_FOR_SIGNED } from '@shared/media-naming';
import { api } from '../../api/client';
import { fieldToneClass, ValidationBadge } from '../records/ValidationBadge';
import { Button, Checkbox, Dialog, Field, IconButton, Input, Select, useToast } from '../ui';
import { tr } from '../../i18n';

const PLACEHOLDER_BY_CATEGORY: Record<string, string> = {
  CI_FRONTE_RETRO: tr('Fronte retro 2026'),
  PATENTE: tr('Scadenza 2031'),
  PASSAPORTO: tr('Pagina anagrafica'),
  PERMESSO_SOGGIORNO: tr('Rinnovo questura'),
  TESSERA_SANITARIA: tr('Fronte retro'),
  VISURA_CAMERALE: tr('Aggiornata Q4 2026'),
  NOMINA_AMMINISTRATORE: tr('Delibera assemblea 2026'),
  BOLLETTA_LUCE: tr('Enel bimestre ott-nov 2026'),
  BOLLETTA_GAS: tr('Consumo annuo'),
  PRIVACY_FIRMATA: tr('Consenso 2026'),
  PDA_FIRMATA: tr('Switch luce'),
  CTE_PRECOMPILATA: tr('Offerta Fix 12 mesi'),
  CTE_FIRMATA: tr('Offerta Fix 12 mesi'),
  DOC_INTESTATARIO_CC: tr('CI coniuge'),
  DELEGA_TITOLO_IMMOBILE: tr('Contratto affitto'),
  MODULO_IVA_ACCISE: tr('Agevolata 10%')
};

function customLabelPlaceholder(category: string): string {
  return PLACEHOLDER_BY_CATEGORY[category] ?? tr('Es. descrizione breve');
}

/** Campi riutilizzabili per classificazione obbligatoria + testo opzionale + anteprima nome file standard. */
export function DocumentClassifyFields({
  category,
  onCategoryChange,
  customLabel,
  onCustomLabelChange,
  issueDate,
  onIssueDateChange,
  expiryDate,
  onExpiryDateChange,
  allowedCategories,
  sampleFilename = 'documento.pdf',
  fileCount = 1,
  errorText,
  compact = false
}: {
  category: string;
  onCategoryChange: (v: string) => void;
  customLabel: string;
  onCustomLabelChange: (v: string) => void;
  issueDate?: string;
  onIssueDateChange?: (v: string) => void;
  expiryDate?: string;
  onExpiryDateChange?: (v: string) => void;
  allowedCategories?: readonly string[];
  sampleFilename?: string;
  fileCount?: number;
  errorText?: string | false;
  compact?: boolean;
}) {
  const options = useMemo(() => {
    const base = allowedCategories?.length
      ? MEDIA_CATEGORIES.filter((c) => allowedCategories.includes(c.value))
      : MEDIA_CATEGORIES;
    return base;
  }, [allowedCategories]);

  const previewName = category
    ? formatStandardMediaName(category, customLabel, sampleFilename, fileCount > 1 ? 1 : undefined)
    : '';

  return (
    <div className={compact ? 'grid grid-cols-1 md:grid-cols-2 gap-3' : 'space-y-3'}>
      <Field
        label={
          <>
            {tr('Tipo di documento')}
            {errorText && (
              <ValidationBadge
                value={category}
                isValid={Boolean(category)}
                required
                validText={tr('Tipo selezionato')}
                missingText={tr('Scegli obbligatorio')}
              />
            )}
          </>
        }
        error={errorText}
      >
        <Select
          value={category}
          onChange={(e) => onCategoryChange(e.target.value)}
          className={errorText && !category ? fieldToneClass(category, false) : category ? fieldToneClass(category, true) : ''}
          aria-invalid={Boolean(errorText && !category) || undefined}
        >
          <option value="">{tr('— Scegli il tipo di documento…')}</option>
          {options.map((c) => (
            <option key={c.value} value={c.value}>{tr(c.label)}</option>
          ))}
        </Select>
      </Field>
      <Field label={tr('Testo aggiuntivo nel nome file (facoltativo)')}>
        <Input
          value={customLabel}
          onChange={(e) => onCustomLabelChange(e.target.value)}
          placeholder={customLabelPlaceholder(category)}
          maxLength={80}
          disabled={!category}
        />
      </Field>
      {onIssueDateChange && onExpiryDateChange && (
        <div className={`${compact ? 'md:col-span-2' : ''} grid grid-cols-1 sm:grid-cols-2 gap-3`}>
          <Field label={tr('Data rilascio (facoltativa)')}>
            <Input type="date" value={issueDate || ''} onChange={(e) => onIssueDateChange(e.target.value)} />
          </Field>
          <Field label={tr('Data scadenza (facoltativa)')}>
            <Input type="date" value={expiryDate || ''} onChange={(e) => onExpiryDateChange(e.target.value)} />
          </Field>
        </div>
      )}
      {category && (
        <div className={`${compact ? 'md:col-span-2' : ''} rounded border border-line bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700`}>
          <span className="inline-flex flex-wrap items-center gap-1">
            <FileText className="w-3.5 h-3.5 text-brand shrink-0" aria-hidden="true" />
            <span>{tr('Nome file archiviato:')}</span>
            <code className="font-mono font-semibold text-slate-900 break-all">{previewName}</code>
            {fileCount > 1 && <span className="text-muted">({tr('{{n}} file numerati automaticamente', { n: fileCount })})</span>}
          </span>
        </div>
      )}
    </div>
  );
}

/** Modale unico per caricare allegati classificati o rinominare/riclassificare un allegato esistente. */
export function ClassifyUploadModal({
  mode,
  clientId,
  title,
  defaultCategory = '',
  allowedCategories,
  supplyPointId,
  contractId,
  item,
  onDone,
  onClose
}: {
  mode: 'upload' | 'rename';
  clientId: number;
  title?: string;
  defaultCategory?: string;
  allowedCategories?: readonly string[];
  supplyPointId?: number | null;
  contractId?: number | null;
  item?: Record<string, any>;
  onDone: () => Promise<void> | void;
  onClose: () => void;
}) {
  const toast = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [category, setCategory] = useState(
    mode === 'rename' && item ? String(item.category || '') : defaultCategory
  );
  const [customLabel, setCustomLabel] = useState(
    mode === 'rename' && item ? extractCustomSuffix(String(item.originalName || ''), String(item.category || '')) : ''
  );
  const [issueDate, setIssueDate] = useState(mode === 'rename' && item ? String(item.issueDate || '') : '');
  const [expiryDate, setExpiryDate] = useState(mode === 'rename' && item ? String(item.expiryDate || '') : '');
  const [autoReplace, setAutoReplace] = useState(true);
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const canAutoReplace = mode === 'upload' && Boolean(PENDING_CATEGORY_FOR_SIGNED[category]?.length);

  const sampleFilename = mode === 'rename' && item
    ? String(item.originalName || 'documento.pdf')
    : (files[0]?.name || 'documento.pdf');

  const submit = async () => {
    if (!category) {
      toast.error(tr('Scegli prima il tipo di documento.'));
      return;
    }
    if (mode === 'upload' && files.length === 0) {
      toast.error(tr('Seleziona almeno un file dal PC.'));
      return;
    }
    setBusy(true);
    try {
      if (mode === 'rename' && item) {
        await api(`/api/media/${item.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            category,
            customLabel,
            renameStandard: true,
            issueDate: issueDate || null,
            expiryDate: expiryDate || null
          })
        });
        toast.success(tr('Allegato riclassificato e rinominato.'));
      } else {
        const fd = new FormData();
        fd.append('clientId', String(clientId));
        fd.append('category', category);
        fd.append('customLabel', customLabel);
        fd.append('renameStandard', '1');
        if (issueDate) fd.append('issueDate', issueDate);
        if (expiryDate) fd.append('expiryDate', expiryDate);
        if (supplyPointId) fd.append('supplyPointId', String(supplyPointId));
        if (contractId) fd.append('contractId', String(contractId));
        if (canAutoReplace && autoReplace) fd.append('autoReplacePending', '1');
        files.forEach((f) => fd.append('files', f));
        const res = await api<{ replaced?: string[] }>('/api/media/upload', { method: 'POST', body: fd });
        const rep = res.replaced?.length || 0;
        toast.success(
          rep > 0
            ? tr('Documento firmato caricato (sostituito {{n}} in attesa di firma).', { n: rep })
            : files.length === 1 ? tr('Allegato classificato e caricato.') : tr('{{n}} allegati classificati e caricati.', { n: files.length })
        );
      }
      await onDone();
      onClose();
    } catch (e) {
      toast.error(tr('Operazione non riuscita: {{message}}', { message: (e as Error).message }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      onClose={onClose}
      aria-label={title || (mode === 'rename' ? tr('Rinomina e riclassifica allegato') : tr('Classifica e carica allegato'))}
      className="m-auto w-[min(560px,calc(100vw-2rem))] p-0 rounded-lg border border-line bg-white shadow-2xl overflow-hidden backdrop:bg-black/60"
    >
      <div className="px-4 py-3 border-b border-line bg-head flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-semibold text-sm text-slate-900">
          <FileText className="w-4 h-4 text-brand" aria-hidden="true" />
          {title || (mode === 'rename' ? tr('Rinomina e riclassifica allegato') : tr('Classifica e carica allegato'))}
        </div>
        <IconButton label={tr('Chiudi')} onClick={onClose}><X className="w-4 h-4" /></IconButton>
      </div>

      <div className="p-4 space-y-4 text-xs">
        <DocumentClassifyFields
          category={category}
          onCategoryChange={setCategory}
          customLabel={customLabel}
          onCustomLabelChange={setCustomLabel}
          issueDate={issueDate}
          onIssueDateChange={setIssueDate}
          expiryDate={expiryDate}
          onExpiryDateChange={setExpiryDate}
          allowedCategories={allowedCategories}
          sampleFilename={sampleFilename}
          fileCount={mode === 'upload' ? Math.max(1, files.length) : 1}
        />

        {canAutoReplace && (
          <Checkbox checked={autoReplace} onChange={(e) => setAutoReplace(e.target.checked)}>
            {tr('Sostituisci automaticamente il documento in attesa di firma della stessa pratica')}
          </Checkbox>
        )}

        {mode === 'upload' && (
          <div className="space-y-2">
            <label
              className={`flex flex-col items-center justify-center rounded-md border-2 border-dashed px-4 py-5 text-center focus-ring ${
                category
                  ? 'border-brand bg-sky-50/40 hover:bg-sky-50 cursor-pointer'
                  : 'border-slate-300 bg-slate-100 text-muted cursor-not-allowed'
              }`}
            >
              <Upload className="w-5 h-5 mb-1" aria-hidden="true" />
              <span className="font-medium">
                {files.length > 0
                  ? (files.length === 1 ? files[0].name : tr('{{n}} file selezionati', { n: files.length }))
                  : tr('Scegli uno o più file (PDF, JPG, PNG, HEIC, DOC, XLSX)')}
              </span>
              <input
                ref={inputRef}
                type="file"
                multiple
                disabled={!category}
                accept=".pdf,.jpg,.jpeg,.png,.webp,.heic,.bmp,.doc,.docx,.xlsx"
                className="sr-only"
                onChange={(e) => setFiles(Array.from(e.target.files || []))}
              />
            </label>
            {files.length > 1 && category && (
              <ul className="space-y-0.5 text-[11px] font-mono text-slate-700 bg-slate-50 border border-line rounded p-2">
                {files.map((f, i) => (
                  <li key={`${f.name}-${i}`}>
                    {formatStandardMediaName(category, customLabel, f.name, i + 1)}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      <div className="px-4 py-3 border-t border-line bg-slate-50 flex justify-end gap-2">
        <Button onClick={onClose} disabled={busy}>{tr('Annulla')}</Button>
        <Button
          variant="primary"
          loading={busy}
          disabled={!category || (mode === 'upload' && files.length === 0)}
          onClick={() => void submit()}
        >
          {mode === 'rename' ? tr('Salva classificazione') : tr('Carica e archivia')}
        </Button>
      </div>
    </Dialog>
  );
}
