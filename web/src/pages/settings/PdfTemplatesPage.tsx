import React, { useEffect, useState } from 'react';
import { Download, Eye, RefreshCw } from 'lucide-react';
import { api } from '../../api/client';
import { Button, CardHeader, cardClass, Field, Input, LoadError, PageSkeleton, useFormSnapshot, useToast } from '../../components/ui';
import { FilePreview } from '../../components/files/FilePreview';
import { useDownload } from '../../components/files/useDownload';
import { tr } from '../../i18n';

interface TemplateSettings { agencyName: string; subtitle: string; versionLabel: string; defaultFooterNote: string }

/** Modelli PDF: intestazione e piè di pagina delle schede di raccolta dati (privati e aziende). */
export function PdfTemplatesPage() {
  const [f, setF] = useState<TemplateSettings | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<'privati' | 'condomini' | 'aziende' | null>(null);
  const toast = useToast();
  const download = useDownload();
  const { markSaved } = useFormSnapshot('pdf-templates', f, { enabled: f != null });
  const load = () => {
    setError('');
    api<{ settings: TemplateSettings | null }>('/api/pdf-forms/templates/settings')
      .then((r) => { const v = r.settings || { agencyName: '', subtitle: '', versionLabel: '', defaultFooterNote: '' }; setF(v); markSaved(v); })
      .catch((e) => setError((e as Error).message));
  };
  useEffect(load, [markSaved]);
  if (error) return <LoadError message={error} onRetry={load} />;
  if (!f) return <PageSkeleton />;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/api/pdf-forms/templates/settings', { method: 'PUT', body: JSON.stringify(f) });
      markSaved(f);
      toast.success(tr('Modelli PDF rigenerati.'));
    } catch (e2) {
      toast.error(tr('Modelli PDF non rigenerati: {{message}}', { message: (e2 as Error).message }));
    } finally { setBusy(false); }
  };
  const field = (k: keyof TemplateSettings, label: string) => <Field label={label}><Input value={f[k] || ''} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></Field>;
  const apiMode = (m: 'privati' | 'condomini' | 'aziende') => (m === 'aziende' ? 'business' : m);
  const modeLabel = (m: 'privati' | 'condomini' | 'aziende') => (m === 'privati' ? tr('Privati') : m === 'condomini' ? tr('Condomini') : tr('Aziende'));
  return (
    <form onSubmit={save} className={`${cardClass} max-w-3xl page-measure`}>
      <CardHeader level={3} title={tr('Intestazione dei PDF')} info={tr('Vale per la scheda raccolta dati, versioni privati, condomini e aziende. Salvando si rigenerano tutte e tre.')} />
      <div className="p-4 space-y-4 text-xs">
        <div className="grid sm:grid-cols-2 gap-3">
          {field('agencyName', tr('Nome agenzia'))}
          {field('subtitle', tr('Sottotitolo'))}
          {field('versionLabel', tr('Versione'))}
          {field('defaultFooterNote', tr('Nota a piè di pagina'))}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" loading={busy} variant="primary" icon={<RefreshCw className="w-4 h-4" />}>{tr('Salva e rigenera i tre PDF')}</Button>
          {(['privati', 'condomini', 'aziende'] as const).map((m) => (
            <span key={m} className="inline-flex items-center gap-1">
              <Button onClick={() => setPreview(m)} icon={<Eye className="w-4 h-4" />}>
                {tr('Anteprima ({{v}})', { v: modeLabel(m) })}
              </Button>
              <Button onClick={() => download(`/api/pdf-forms/templates/${apiMode(m)}/blank`, `modulo-${m}-vuoto-v3.pdf`)} icon={<Download className="w-4 h-4" />}>
                {tr('Scarica PDF vuoto ({{v}})', { v: modeLabel(m) })}
              </Button>
            </span>
          ))}
        </div>
      </div>
      {preview && (
        <FilePreview
          name={`modulo-${preview}-vuoto-v3.pdf`}
          viewUrl={`/api/pdf-forms/templates/${apiMode(preview)}/blank?inline=1`}
          downloadUrl={`/api/pdf-forms/templates/${apiMode(preview)}/blank`}
          pdf
          onClose={() => setPreview(null)}
        />
      )}
    </form>
  );
}
