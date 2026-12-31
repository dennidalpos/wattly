import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { FileUp, UserPlus } from 'lucide-react';
import { api } from '../api/client';
import { fmtDate, fmtDateTime, usePortal } from '../context/PortalContext';
import { fmtDayOf } from '../lib/format';
import { koLink } from '../context/MenuCounts';
import { useOriginName } from '../context/ScopeContext';
import { useFromHere } from '../context/NavigationTrailContext';
import { consentOf, ContactBar } from '../components/records/ContactLinks';
import { finishCallback, outcomeLabel } from '../components/records/ContactOutcome';
import type { FirstStep } from '@shared/first-steps';
import { portalGroup } from '@shared/portal-rows';
import { WAITING_STATUSES, type WaitingStatus } from '@shared/waiting-contracts';
import { FirstStepList, NextStep, stepsToShow, WorkAloneButton, type FirstStepsData } from '../components/steps/FirstSteps';
import { EndingRecords, type EndingRecordsData } from '../components/records/EndingRecords';
import { AgentWarningsBanner } from '../components/records/AgentWarningsBanner';
import { operationLabel, statusLabel } from '../components/records/StatusBadge';
import { Notice, Button, buttonClass, LoadError, PageSkeleton, Stat, StatRow, CardHeader, cardClass, ScrollBox, useToast } from '../components/ui';
import { HubHeader } from '../components/layout/TabHub';
import { locale, tr } from '../i18n';

interface TodayData extends EndingRecordsData {
  today: string;
  horizonDays: number;
  ko: Array<{ id: number; clientId: number | null; cliente: string; gestore: string; tipologia: string; stato: string; esito: string | null; dataContratto: string | null; podPdr: string | null; source: 'portale' | 'gestionale'; origin: string }>;
  koCount: number;
  koOnPortal: boolean;
  expiringCount: number;
  /** Come `expiringCount`, senza le forniture rimandate da un richiamo. */
  contactCount: number;
  callbacks: Array<{ id: number; clientId: number; cliente: string; contactPhone: string | null; contactLandline: string | null; contactEmail: string | null; contactClientType: string; contactConsent: number; dueDate: string; contractId: number | null; commodity: string | null; fornitore: string | null; podPdr: string | null; outcome: string | null; note: string | null }>;
  changes: Array<{ id: number; clientId: number | null; cliente: string; gestore: string; tipologia: string; da: string; a: string; quando: string; origin: string }>;
  expiring: Array<{ id: number; clientId: number; cliente: string; contactPhone: string | null; contactLandline: string | null; contactEmail: string | null; contactClientType: string; contactConsent: number; fornitore: string; offerta: string | null; commodity: string; scadenza: string; podPdr: string | null; origin: string }>;
  expiredCount: number;
  docs: Array<{ clientId: number; cliente: string; contactPhone: string | null; contactLandline: string | null; contactEmail: string | null; contactClientType: string; contactConsent: number; scadenza: string }>;
  openOnPortal: number;
  cteExpiring: number;
  /** Pratiche ferme prima dell'attivazione, dalla più vecchia: le prime 30, e quante sono in tutto. */
  waiting: Array<{ id: number; source: 'gestionale' | 'portale'; clientId: number | null; cliente: string | null; fornitore: string | null; tipo: string | null; podPdr: string | null; stato: string; giorni: number; origin: string }>;
  waitingCount: number;
}

/** Stato di una pratica ferma, con che cosa manca. */
const WAITING_FOR: Record<WaitingStatus, string> = {
  BOZZA: tr('Bozza da firmare'), FIRMATO: tr('Firmata da caricare'), IN_LAVORAZIONE: tr('In lavorazione, in attesa'), QUALITY_CALL_OTP: tr('In verifica, in attesa')
};
const OPEN_ON_PORTAL = '/portali/pratiche?gruppo=lavorazione';

function Section({ title, extra, count, empty, children, link }: { title: string; /** Sotto l'elenco, anche se è vuoto */ extra?: React.ReactNode; count: number; empty: string; children: React.ReactNode; link?: { to: string; label: string } }) {
  return (
    <section className={`${cardClass} overflow-hidden`}>
      <CardHeader title={title} count={count || undefined}
        actions={link && count > 0 && <Link to={link.to} className="text-xs font-medium text-brand tap-link hover:underline">{link.label}</Link>} />
      {count === 0 ? <p className="px-4 py-3 text-xs text-muted">{empty}</p> : <ScrollBox className="divide-y divide-line">{children}</ScrollBox>}
      {extra && <p className="border-t border-line px-4 py-2 text-xs text-muted">{extra}</p>}
    </section>
  );
}

/** Riga di un elenco, cliccabile per intero. Se è stretta i contatti vanno sotto, così il nome si legge; con un'`action` hanno una riga loro. */
function Row({ to, title, meta, note, tone = 'text-muted', contact, action, onLogged }: { action?: React.ReactNode; onLogged?: () => void; contact?: { clientId: number; contractId?: number | null; contactPhone: string | null; contactLandline: string | null; contactEmail: string | null; contactClientType: string; contactConsent: number }; to?: string | null; title: string; meta?: React.ReactNode; note?: string; tone?: string }) {
  const fromHere = useFromHere();
  const rows = meta ? '' : 'xl:row-span-2';
  return (
    <div className="relative grid grid-cols-[minmax(0,1fr)_auto] xl:grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 px-4 py-2 text-xs hover:bg-slate-50">
      {to
        ? <Link to={to} state={fromHere()} className={`${rows} truncate font-medium text-slate-900 outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-sky-600`}>{title}</Link>
        : <div className={`${rows} truncate font-medium text-slate-900`}>{title}</div>}
      {note && <span className={`justify-self-end tabular-nums xl:row-span-2 ${contact ? '' : 'xl:col-span-2'} ${tone}`}>{note}</span>}
      {meta && <div className="truncate text-muted xl:col-start-1 xl:row-start-2">{meta}</div>}
      {contact && <span className={`relative justify-self-end ${action ? '' : '-mr-2'} ${action ? 'max-xl:col-span-2 max-xl:row-start-3' : 'max-xl:col-start-2'} max-xl:-mb-1 xl:col-start-3 xl:row-start-1 xl:row-span-2 inline-flex items-center gap-x-2`}><ContactBar clientId={contact.clientId} contractId={contact.contractId} onLogged={onLogged} name={title} consent={consentOf(contact)} phone={contact.contactPhone} landline={contact.contactLandline} email={contact.contactEmail} />{action}</span>}
    </div>
  );
}

/** «Nascondi» salvato sul server tra le preferenze dell'utente (stessa chiave in server/src/services/system/first-steps.ts). */
const HIDDEN_PREF = 'primiPassi.nascosti';

/**
 * Primi passi: una riga con il prossimo passo, da aprire per vederli tutti; aperta da sola solo se non se n'è fatto nessuno.
 * Compare finché non si completano la prima volta; si può nascondere e resta nel menu utente.
 */
function GettingStarted({ steps, onHide, onChange }: { steps: FirstStep[]; onHide: () => void; onChange: () => void }) {
  // Si contano i passi necessari: quelli facoltativi non tengono aperta la guida
  const needed = steps.filter((s) => s.state !== 'facoltativo');
  const done = needed.filter((s) => s.state === 'fatto').length;
  const [open, setOpen] = useState(done === 0);
  return (
    <section className={`${cardClass} overflow-hidden`} aria-labelledby="primi-passi">
      <header className="px-4 py-2.5 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
        <div className="flex items-baseline gap-2">
          <h2 id="primi-passi" className="text-sm font-semibold text-slate-900">{tr('Primi passi')}</h2>
          <span className="text-muted tabular-nums">{tr('{{doneCount}} di {{n}} fatti', { doneCount: done, n: needed.length })}</span>
        </div>
        {!open && <NextStep steps={steps} />}
        <div className="ml-auto flex items-center gap-4">
          <Button variant="link" onClick={() => setOpen(!open)} aria-expanded={open} aria-controls={open ? 'primi-passi-elenco' : undefined}>
            {open ? tr('Chiudi i passi') : tr('Mostra i passi')}
          </Button>
          <Button variant="link" onClick={onHide}>{tr('Nascondi')}</Button>
        </div>
      </header>
      {open && <div id="primi-passi-elenco" className="border-t border-line"><FirstStepList steps={steps} extra={{ agente: <WorkAloneButton onDone={onChange} /> }} /></div>}
    </section>
  );
}

export function TodayPage() {
  const originName = useOriginName();
  const { portals, hasPortals, lastFinishedAt } = usePortal();
  const [data, setData] = useState<TodayData | null>(null);
  const [first, setFirst] = useState<FirstStepsData | null>(null);
  const toast = useToast();
  const steps = first?.hidden ? undefined : stepsToShow(first);

  const [error, setError] = useState('');
  const load = () => {
    setError('');
    // Un errore qui non deve togliere il resto della pagina
    api<FirstStepsData>('/api/first-steps').then(setFirst).catch(() => setFirst(null));
    api<TodayData>('/api/dashboard/today').then(setData).catch((e) => setError((e as Error).message));
  };
  useEffect(load, [lastFinishedAt]);
  const hide = async () => {
    try {
      await api(`/api/preferences/${HIDDEN_PREF}`, { method: 'PUT', body: JSON.stringify({ value: true }) });
      setFirst((f) => f && { ...f, hidden: true });
    } catch (e) { toast.error((e as Error).message); }
  };

  const finish = async (r: TodayData['callbacks'][number]) => {
    try {
      await finishCallback(r.clientId, r.id);
      toast.success(tr('Richiamo segnato come fatto.'));
      load();
    } catch (e) { toast.error((e as Error).message); }
  };
  const putOff = data ? data.expiringCount - data.contactCount : 0;

  const news = portals.flatMap((p) => {
    const r = p.job && p.job.status !== 'running' ? p.job.result.pratiche : undefined;
    return r && (r.statusChanges > 0 || r.createdContracts > 0) ? [{ id: p.id, name: p.name, finishedAt: p.job!.finishedAt, ...r }] : [];
  });

  return (
    <div className="space-y-5">
      <HubHeader
        subtitle={<span className="inline-block first-letter:uppercase">{new Date().toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })}</span>}
        actions={
          <>
            <Link to="/clienti/nuovo-da-documento" className={buttonClass('secondary')}>
              <FileUp className="w-3.5 h-3.5" /> {tr('Da bolletta')}
            </Link>
            <Link to="/clienti?nuovo=1" className={buttonClass(steps ? 'secondary' : 'primary')}>
              <UserPlus className="w-3.5 h-3.5" /> {tr('Nuovo cliente')}
            </Link>
          </>
        }
      />

      {steps && <GettingStarted steps={steps} onHide={() => void hide()} onChange={load} />}

      <AgentWarningsBanner />

      {news.map((n) => (
        <Notice key={n.id}>
          {tr('{{name}}, ultimo aggiornamento ({{finishedAt}}):', { name: n.name, finishedAt: fmtDateTime(n.finishedAt) })} <strong>{n.statusChanges}</strong> {tr('cambi di stato,')}{' '}
          <strong>{n.createdContracts}</strong> {tr('nuove pratiche dal portale.')}
        </Notice>
      ))}

      {error ? <LoadError message={error} onRetry={load} /> : !data ? <PageSkeleton /> : (
        <>
          <StatRow>
            <Stat to={koLink(data.koOnPortal)} label={tr('Pratiche KO da gestire')} value={data.koCount} alert={data.koCount > 0 && 'red'} />
            <Stat to="/pratiche/scadenze?filter=due" label={tr('Scadenze entro {{horizonDays}} giorni', { horizonDays: data.horizonDays })} value={data.expiringCount} alert={data.expiringCount > 0 && 'amber'} />
            {hasPortals && <Stat to={OPEN_ON_PORTAL} label={tr('In lavorazione sul portale')} value={data.openOnPortal} />}
            <Stat to="/offerte" label={tr('CTE in scadenza entro 30 giorni')} value={data.cteExpiring} alert={data.cteExpiring > 0 && 'amber'} />
          </StatRow>

          <div className="grid lg:grid-cols-2 items-start gap-4 *:min-w-0">
            <div className="space-y-4">
              <Section title={tr('Richiami')} count={data.callbacks.length} empty={tr('Nessun richiamo da fare oggi.')}>
                {data.callbacks.map((r) => (
                  <Row key={r.id} to={`/clienti/${r.clientId}/cronologia`} title={r.cliente} contact={r} onLogged={load}
                    action={<Button variant="link" className="max-md:p-2" aria-label={tr('Fatto: {{name}}', { name: r.cliente })} onClick={() => void finish(r)}>{tr('Fatto')}</Button>}
                    meta={[r.fornitore && `${tr(r.commodity ?? '')} ${r.fornitore}`, outcomeLabel(r.outcome), r.note].filter(Boolean).join(' · ')}
                    note={r.dueDate < data.today ? tr('arretrato dal {{date}}', { date: fmtDate(r.dueDate) }) : tr('oggi')}
                    tone={r.dueDate < data.today ? 'font-medium text-rose-700' : 'text-slate-700'} />
                ))}
              </Section>

              <Section title={tr('Da ricontattare')} count={data.contactCount} empty={putOff ? tr('Nessuna fornitura da ricontattare adesso.') : tr('Nessuna fornitura in scadenza.')} link={{ to: '/pratiche/scadenze?filter=contact', label: tr('Apri Scadenze') }}
                extra={putOff > 0 && (putOff === 1 ? tr('1 fornitura rimandata a un richiamo: è in Scadenze.') : tr('{{n}} forniture rimandate a un richiamo: sono in Scadenze.', { n: putOff }))}>
                {data.expiring.map((e) => (
                  <Row key={e.id} to={`/clienti/${e.clientId}`} title={e.cliente} contact={{ ...e, contractId: e.id }} onLogged={load}
                    meta={[`${tr(e.commodity)} ${e.fornitore}`, e.offerta, originName(e.origin)].filter(Boolean).join(' · ')}
                    note={e.scadenza < data.today ? tr('scaduta {{scadenza}}', { scadenza: fmtDate(e.scadenza) }) : fmtDate(e.scadenza)}
                    tone={e.scadenza < data.today ? 'font-medium text-rose-700' : 'text-slate-700'} />
                ))}
              </Section>
            </div>

            <div className="space-y-4">
              <Section title={tr('Pratiche KO')} count={data.koCount} empty={tr('Nessuna pratica KO.')} link={{ to: koLink(data.koOnPortal), label: tr('Vedi tutte') }}>
                {data.ko.map((k) => (
                  <Row key={`${k.source}-${k.id}`} to={k.clientId ? `/clienti/${k.clientId}/pratiche` : null} title={k.cliente}
                    meta={<>{portalGroup(k.stato) === 'storno' && <span className="font-semibold text-amber-800">{tr('Storno')} · </span>}{`${k.gestore} · ${k.source === 'gestionale' ? operationLabel(k.tipologia) : k.tipologia}${k.esito ? ` · ${k.esito}` : ''}${originName(k.origin) && ` · ${originName(k.origin)}`}`}</>} note={fmtDate(k.dataContratto)} />
                ))}
              </Section>

              <Section title={tr('Pratiche ferme')} count={data.waitingCount} empty={tr('Nessuna pratica ferma.')}
                extra={data.waitingCount > data.waiting.length && <>
                  {tr('Qui le {{n}} ferme da più tempo. Le altre, per stato:', { n: data.waiting.length })}{' '}
                  {[...WAITING_STATUSES.map((s) => [`/pratiche?status=${s}`, statusLabel(s)]), ...(hasPortals ? [[OPEN_ON_PORTAL, tr('Sul portale')]] : [])].map(([to, label], i) => (
                    <React.Fragment key={to}>{i > 0 && ' · '}<Link to={to} className="font-medium text-brand tap-link hover:underline">{label}</Link></React.Fragment>
                  ))}
                </>}>
                {data.waiting.map((w) => (
                  // Sul telefono la riga va a capo: stato e fornitore si devono leggere
                  <Row key={`${w.source}-${w.id}`} to={w.source === 'portale' ? OPEN_ON_PORTAL : `/clienti/${w.clientId}/pratiche?pratica=${w.id}`} title={w.cliente || '—'}
                    meta={<span className="whitespace-normal">{[w.source === 'portale' ? tr('Sul portale: {{state}}', { state: w.stato }) : WAITING_FOR[w.stato as WaitingStatus], [w.tipo && tr(w.tipo), w.fornitore].filter(Boolean).join(' '), w.podPdr, originName(w.origin)].filter(Boolean).join(' · ')}</span>}
                    note={w.giorni === 1 ? tr('1 giorno') : tr('{{n}} giorni', { n: w.giorni })} tone="text-slate-700" />
                ))}
              </Section>

              <EndingRecords mandates={data.mandates} recordFiles={data.recordFiles} />

              <Section title={tr('Documenti d\'identità in scadenza')} count={data.docs.length} empty={tr('Nessun documento in scadenza.')}>
                {data.docs.map((d) => (
                  <Row key={d.clientId} to={`/clienti/${d.clientId}`} title={d.cliente} contact={d} onLogged={load}
                    note={d.scadenza < data.today ? tr('scaduto {{scadenza}}', { scadenza: fmtDate(d.scadenza) }) : fmtDate(d.scadenza)} tone={d.scadenza < data.today ? 'font-medium text-rose-700' : 'text-slate-700'} />
                ))}
              </Section>

              <Section title={tr('Cambi di stato, ultimi 7 giorni')} count={data.changes.length} empty={hasPortals ? tr('Nessun cambio di stato dal portale.') : tr('Nessun cambio di stato.')} link={hasPortals ? { to: '/portali/pratiche', label: tr('Pratiche dal portale') } : undefined}>
                {data.changes.map((c) => (
                  <Row key={c.id} to={c.clientId ? `/clienti/${c.clientId}` : null} title={c.cliente}
                    meta={[c.gestore, c.tipologia, `${c.da} → ${c.a}`, originName(c.origin)].filter(Boolean).join(' · ')} note={fmtDayOf(c.quando)} />
                ))}
              </Section>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
