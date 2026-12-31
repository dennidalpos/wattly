import React, { useEffect, useState } from 'react';
import { Save } from 'lucide-react';
import { api, fieldErrorOf, type FieldError } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { Button, Checkbox, Field, Input, LoadError, Select, PageSkeleton, useFormSnapshot, useToast, CardHeader, cardClass } from '../../components/ui';
import { LogoSection } from './LogoSection';
import { SourceLink } from '../../components/records/SourceLink';
import { TEXT_CASES, type TextCase } from '../../../../shared/src/text-case';
import type { WaitingThresholds } from '@shared/waiting-contracts';
import { tr } from '../../i18n';

interface OrgSettings extends WaitingThresholds { orgName: string; orgSubtitle: string; agencyName: string; expiryWarningDays: number; mapsEnabled: boolean; textCase: TextCase }
const pick = (s: OrgSettings): OrgSettings => ({ orgName: s.orgName, orgSubtitle: s.orgSubtitle, agencyName: s.agencyName, expiryWarningDays: s.expiryWarningDays, waitingDraftDays: s.waitingDraftDays, waitingSignedDays: s.waitingSignedDays, waitingProcessDays: s.waitingProcessDays, mapsEnabled: s.mapsEnabled, textCase: s.textCase });
const CASE_LABELS: Record<TextCase, string> = { MAIUSCOLO: tr('TUTTO MAIUSCOLO'), MINUSCOLO: tr('tutto minuscolo'), NATURALE: tr('Scrittura naturale') };
const WAITING_LABELS: Array<[keyof WaitingThresholds, string]> = [
  ['waitingDraftDays', tr('Bozza da firmare')], ['waitingSignedDays', tr('Firmata da caricare')], ['waitingProcessDays', tr('In lavorazione o in verifica')]
];


/** Dati e logo dell'organizzazione. I portali e il loro aggiornamento stanno in Moduli. */
export function OrgSettingsPage() {
  const { refresh, reloadOrg } = useAuth();
  const toast = useToast();
  const [s, setS] = useState<OrgSettings | null>(null);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const { markSaved } = useFormSnapshot('org-settings', s, { enabled: s != null });
  const [err, setErr] = useState<FieldError | null>(null);
  const errOf = (k: string) => err?.field === k && err.text;

  const load = () => {
    setLoadError('');
    api<{ settings: OrgSettings }>('/api/settings').then((r) => { const v = pick(r.settings); setS(v); markSaved(v); }).catch((e) => setLoadError((e as Error).message));
  };
  useEffect(load, [markSaved]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!s) return;
    setErr(null); setBusy(true);
    try {
      const r = await api<{ settings: OrgSettings }>('/api/settings', { method: 'PUT', body: JSON.stringify(s) });
      const v = pick(r.settings);
      setS(v); markSaved(v);
      toast.success(tr('Impostazioni salvate.'));
      void refresh();
      void reloadOrg();
    } catch (e2) {
      const fe = fieldErrorOf(e2);
      if (fe.field) setErr(fe); else toast.error(fe.text);
    } finally { setBusy(false); }
  };

  if (loadError) return <LoadError message={loadError} onRetry={load} />;
  if (!s) return <PageSkeleton />;
  return (
    <div className="space-y-4 max-w-3xl page-measure">
      <form onSubmit={save} className={cardClass}>
        <CardHeader level={3} title={tr('Dati dell\'organizzazione')} />
        <div className="p-4 space-y-3">
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label={tr('Nome agenzia / team')} error={errOf('orgName')}><Input value={s.orgName} onChange={(e) => setS({ ...s, orgName: e.target.value })} /></Field>
            <Field label={tr('Sottotitolo')} error={errOf('orgSubtitle')}><Input value={s.orgSubtitle} onChange={(e) => setS({ ...s, orgSubtitle: e.target.value })} /></Field>
            <Field className="sm:col-span-2" label={tr('Ragione sociale mandataria')} error={errOf('agencyName')} info={tr('Sulle PDA compare l\'agenzia del mandato dell\'agente per quel fornitore. Questo nome vale solo se l\'agente non ha un mandato con un\'agenzia.')}><Input value={s.agencyName} onChange={(e) => setS({ ...s, agencyName: e.target.value.toUpperCase() })} /></Field>
            <Field label={tr('Avviso scadenze forniture (giorni prima)')} error={errOf('expiryWarningDays')} info={tr('Vale per Oggi, per «Da ricontattare» in Scadenze, per il filtro delle scadenze in Clienti e per il colore delle scadenze vicine.')} hint={<>{tr('Un rinnovo con nuove condizioni va comunicato al cliente almeno 3 mesi prima.')} <SourceLink entry="preavviso-rinnovo" /></>}><Input type="number" min={15} max={365} value={s.expiryWarningDays} onChange={(e) => setS({ ...s, expiryWarningDays: Number(e.target.value) })} /></Field>
            <Field label={tr('Scrittura dei campi')} error={errOf('textCase')} hint={tr('Salvando si riscrivono anche i dati già inseriti.')}
              info={tr('Vale per clienti, forniture, agenzie, fornitori, agenti e note. Con la scrittura naturale i nomi hanno l\'iniziale maiuscola e le frasi la maiuscola dopo il punto. Codici, sigle, siti ed email di accesso non cambiano.')}>
              <Select value={s.textCase} onChange={(e) => setS({ ...s, textCase: e.target.value as TextCase })}>
                {TEXT_CASES.map((c) => <option key={c} value={c}>{CASE_LABELS[c]}</option>)}
              </Select>
            </Field>
          </div>
          <fieldset>
            <legend className="text-xs font-medium text-slate-900">{tr('Pratiche ferme: dopo quanti giorni avvisare')}</legend>
            <p className="mb-2 text-xs text-muted">{tr('I giorni si contano dall\'ultimo cambio di stato. Le pratiche compaiono in Oggi e negli avvisi in alto.')}</p>
            <div className="grid sm:grid-cols-3 gap-3">
              {WAITING_LABELS.map(([k, label]) => (
                <Field key={k} label={label} error={errOf(k)}><Input type="number" min={1} max={365} value={s[k]} onChange={(e) => setS({ ...s, [k]: Number(e.target.value) })} /></Field>
              ))}
            </div>
          </fieldset>
          <div>
            <Checkbox checked={s.mapsEnabled} onChange={(e) => setS({ ...s, mapsEnabled: e.target.checked })}>{tr('Mappa degli indirizzi con OpenStreetMap')}</Checkbox>
            <p className="mt-1 text-xs text-muted">{tr('A OpenStreetMap si invia solo l\'indirizzo, mai nomi o codici.')}</p>
          </div>
          <Button type="submit" variant="primary" size="sm" loading={busy} icon={<Save className="w-3.5 h-3.5" />}>{tr('Salva')}</Button>
        </div>
      </form>
      <LogoSection />
    </div>
  );
}
