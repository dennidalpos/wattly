import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { FileUp, UserPlus } from 'lucide-react';
import { api, can, type UserInfo } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { fmtDate, fmtDateTime, usePortal } from '../context/PortalContext';
import { useOriginName } from '../context/ScopeContext';
import { ContactBar } from '../components/ContactLinks';
import { StepCircle } from '../components/StepCircle';
import { operationLabel } from '../components/StatusBadge';
import { Button, buttonClass, LoadError, PageSkeleton, Stat, StatRow, CardHeader, PageHeader, cardClass, ScrollBox } from '../components/ui';
import { locale, tr } from '../i18n';

interface SetupInfo {
  clients: number;
  mandates: number;
  portals: number;
  portalAccounts: number;
  orgNameSet: boolean;
}

interface TodayData {
  today: string;
  setup?: SetupInfo;
  horizonDays: number;
  ko: Array<{ id: number; clientId: number | null; cliente: string; gestore: string; tipologia: string; stato: string; esito: string | null; dataContratto: string | null; podPdr: string | null; source: 'portale' | 'gestionale'; origin: string }>;
  koCount: number;
  expiringCount: number;
  changes: Array<{ id: number; clientId: number | null; cliente: string; gestore: string; tipologia: string; da: string; a: string; quando: string; origin: string }>;
  expiring: Array<{ id: number; clientId: number; cliente: string; contactPhone: string | null; contactEmail: string | null; fornitore: string; offerta: string | null; commodity: string; scadenza: string; podPdr: string | null; origin: string }>;
  expiredCount: number;
  docs: Array<{ clientId: number; cliente: string; contactPhone: string | null; contactEmail: string | null; scadenza: string }>;
  openOnPortal: number;
  cteExpiring: number;
}

function Section({ title, count, empty, children, link }: { title: string; count: number; empty: string; children: React.ReactNode; link?: { to: string; label: string } }) {
  return (
    <section className={`${cardClass} overflow-hidden`}>
      <CardHeader title={title} count={count || undefined}
        actions={link && count > 0 && <Link to={link.to} className="text-xs font-medium text-brand hover:underline">{link.label}</Link>} />
      {count === 0 ? <p className="px-4 py-3 text-xs text-muted">{empty}</p> : <ScrollBox className="divide-y divide-line">{children}</ScrollBox>}
    </section>
  );
}

function Row({ to, title, meta, note, tone = 'text-muted', contact }: { contact?: { clientId: number; contactPhone: string | null; contactEmail: string | null }; to?: string | null; title: string; meta?: string; note?: string; tone?: string }) {
  const body = (
    <div className="px-4 py-2 flex items-center justify-between gap-3">
      <div className="min-w-0">
        <div className="text-xs font-medium text-slate-900 truncate">{title}</div>
        {meta && <div className="text-xs text-muted truncate">{meta}</div>}
      </div>
      {note && <span className={`shrink-0 text-xs tabular-nums ${tone}`}>{note}</span>}
    </div>
  );
  const main = to ? <Link to={to} className="block focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sky-600">{body}</Link> : body;
  return (
    <div className="flex flex-wrap items-center justify-end hover:bg-slate-50">
      <div className="flex-1 min-w-48">{main}</div>
      {contact && <span className="shrink-0 mr-2"><ContactBar compact clientId={contact.clientId} name={title} phone={contact.contactPhone} email={contact.contactEmail} /></span>}
    </div>
  );
}

const SETUP_HIDDEN_KEY = 'oggi.primiPassiNascosti';

/**
 * Primi passi (Fase 22): su un gestionale vuoto o appena installato guida l'utente nelle cose da fare per iniziare.
 * Compare finché manca un passo essenziale (mandati o clienti); si può nascondere.
 */
function GettingStarted({ setup, user }: { setup: SetupInfo; user: UserInfo }) {
  const [hidden, setHidden] = useState(() => localStorage.getItem(SETUP_HIDDEN_KEY) === '1');
  const isAdmin = can(user, 'settings.manage');
  // chi lavora su tutti i clienti senza essere amministratore (backoffice) di solito non ha mandati propri
  const needsMandates = isAdmin || !can(user, 'clients.all');
  const steps = [
    ...(isAdmin ? [{ done: setup.orgNameSet, title: tr('Dati dell\'organizzazione'), text: tr('Nome mostrato nel gestionale e nome di riserva per le PDA.'), to: '/impostazioni/organizzazione', cta: tr('Apri Organizzazione') }] : []),
    ...(needsMandates ? [{ done: setup.mandates > 0, title: tr('I tuoi mandati'), text: tr('Con quali fornitori o agenzie lavori: diretto con un fornitore oppure tramite agenzia.'), to: '/mandati/mandati', cta: tr('Aggiungi un mandato') }] : []),
    ...(setup.portals > 0 ? [{ done: setup.portalAccounts > 0, title: tr('Portale dell\'agenzia (facoltativo)'), text: tr('Se la tua agenzia ha un portale, collegalo per ricevere stato delle pratiche, provvigioni e modulistica.'), to: '/mandati/accessi', cta: tr('Collega il portale') }] : []),
    { done: setup.clients > 0, title: tr('I tuoi clienti'), text: tr('Importa l\'elenco che usavi finora (Excel o CSV), oppure crea le schede a mano o da una bolletta.'), to: '/clienti?nuovo=1', cta: tr('Nuovo cliente'), extra: { to: '/strumenti/importa', label: tr('Importa da Excel/CSV') } }
  ];
  const essentialMissing = (needsMandates && setup.mandates === 0) || setup.clients === 0;
  if (!essentialMissing || hidden) return null;
  const doneCount = steps.filter((s) => s.done).length;
  return (
    <section className="bg-white border border-line rounded-lg overflow-hidden" aria-labelledby="primi-passi">
      <header className="px-4 py-3 border-b border-line flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="primi-passi" className="text-sm font-semibold text-slate-900">{tr('Primi passi')}</h2>
          <p className="text-xs text-muted">{tr('{{doneCount}} di {{n}} fatti', { doneCount, n: steps.length })}</p>
        </div>
        <Button variant="link" onClick={() => { localStorage.setItem(SETUP_HIDDEN_KEY, '1'); setHidden(true); }} className="text-xs text-brand-strong">
          {tr('Nascondi')}
        </Button>
      </header>
      <ol className="divide-y divide-line">
        {steps.map((s, i) => (
          <li key={s.title} className="px-4 py-3 flex flex-wrap items-center gap-3">
            <StepCircle n={i + 1} done={s.done} current={i === steps.findIndex((x) => !x.done)} />
            <div className="min-w-0 flex-1">
              <div className={`text-xs font-semibold ${s.done ? 'text-muted' : 'text-slate-900'}`}>{s.title}{s.done && <span className="sr-only"> {tr('(fatto)')}</span>}</div>
              <div className="text-xs text-muted">{s.text}</div>
            </div>
            {!s.done && (
              <div className="flex flex-wrap gap-2">
                {'extra' in s && s.extra && (
                  <Link to={s.extra.to} className={buttonClass('secondary', 'sm')}>{s.extra.label}</Link>
                )}
                <Link to={s.to} className={buttonClass(i === steps.findIndex((x) => !x.done) ? 'primary' : 'secondary', 'sm')}>{s.cta}</Link>
              </div>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

export function TodayPage() {
  const originName = useOriginName();
  const { user } = useAuth();
  const { readable, lastFinishedAt } = usePortal();
  const [data, setData] = useState<TodayData | null>(null);

  const [error, setError] = useState('');
  const load = () => {
    setError('');
    api<TodayData>('/api/dashboard/today').then(setData).catch((e) => setError((e as Error).message));
  };
  useEffect(load, [lastFinishedAt]);

  const news = readable.flatMap((p) => {
    const r = p.job && p.job.status !== 'running' ? p.job.result.pratiche : undefined;
    return r && (r.statusChanges > 0 || r.createdContracts > 0) ? [{ id: p.id, name: p.name, finishedAt: p.job!.finishedAt, ...r }] : [];
  });

  // Con sole righe del portale si apre il portale; altrimenti l'elenco delle pratiche, che le comprende
  const koLink = data && data.ko.length > 0 && data.ko.every((k) => k.source === 'portale') ? '/pratiche/portale?gruppo=ko' : '/pratiche/contratti?status=KO';

  return (
    <div className="space-y-5">
      <PageHeader
        title={tr('Oggi')}
        subtitle={<span className="inline-block first-letter:uppercase">{new Date().toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })}</span>}
        actions={
          <>
            <Link to="/clienti/nuovo-da-documento" className={buttonClass('secondary')}>
              <FileUp className="w-3.5 h-3.5" /> {tr('Da bolletta')}
            </Link>
            <Link to="/clienti?nuovo=1" className={buttonClass('primary')}>
              <UserPlus className="w-3.5 h-3.5" /> {tr('Nuovo cliente')}
            </Link>
          </>
        }
      />

      {data?.setup && user && <GettingStarted setup={data.setup} user={user} />}

      {readable.length > 0 && !readable.some((p) => p.account) && (!data?.setup || (data.setup.clients > 0 && data.setup.mandates > 0)) && (
        <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs">
          <strong>{tr('Collega il tuo account {{name}}', { name: readable.map((p) => p.name).join(' · ') })}</strong> {tr('per ricevere automaticamente stato delle pratiche, provvigioni e modulistica aggiornata.')}{' '}
          <Link to="/mandati/accessi" className="font-semibold underline">{tr('Collega ora')}</Link>
        </div>
      )}

      {news.map((n) => (
        <div key={n.id} className="p-3 rounded-lg bg-sky-50 border border-sky-200 text-brand-strong text-xs">
          {tr('{{name}}, ultimo aggiornamento ({{finishedAt}}):', { name: n.name, finishedAt: fmtDateTime(n.finishedAt) })} <strong>{n.statusChanges}</strong> {tr('cambi di stato,')}{' '}
          <strong>{n.createdContracts}</strong> {tr('nuove pratiche dal portale.')}
        </div>
      ))}

      {error ? <LoadError message={error} onRetry={load} /> : !data ? <PageSkeleton /> : (
        <>
          <StatRow>
            <Stat to={koLink} label={tr('Pratiche KO da gestire')} value={data.koCount} alert={data.koCount > 0 && 'red'} />
            <Stat to="/pratiche/scadenze?filter=due" label={tr('Scadenze entro {{horizonDays}} giorni', { horizonDays: data.horizonDays })} value={data.expiringCount} alert={data.expiringCount > 0 && 'amber'} />
            <Stat to="/pratiche/portale?gruppo=lavorazione" label={tr('Aperte sul portale')} value={data.openOnPortal} />
            <Stat to="/offerte/modulistica" label={tr('CTE in scadenza entro 30 giorni')} value={data.cteExpiring} alert={data.cteExpiring > 0 && 'amber'} />
          </StatRow>

          <div className="grid lg:grid-cols-2 items-start gap-4 *:min-w-0">
            <Section title={tr('Da ricontattare')} count={data.expiringCount} empty={tr('Nessuna fornitura in scadenza.')} link={{ to: '/pratiche/scadenze?filter=due', label: tr('Apri lo Scadenzario') }}>
              {data.expiring.map((e) => (
                <Row key={e.id} to={`/clienti/${e.clientId}`} title={e.cliente} contact={e}
                  meta={[`${tr(e.commodity)} ${e.fornitore}`, e.offerta, originName(e.origin)].filter(Boolean).join(' · ')}
                  note={e.scadenza < data.today ? tr('scaduta {{scadenza}}', { scadenza: fmtDate(e.scadenza) }) : fmtDate(e.scadenza)}
                  tone={e.scadenza < data.today ? 'font-medium text-rose-700' : 'text-slate-700'} />
              ))}
            </Section>

            <div className="space-y-4">
              <Section title={tr('Pratiche KO')} count={data.koCount} empty={tr('Nessuna pratica KO.')} link={{ to: koLink, label: tr('Vedi tutte') }}>
                {data.ko.map((k) => (
                  <Row key={`${k.source}-${k.id}`} to={k.clientId ? `/clienti/${k.clientId}/pratiche` : null} title={k.cliente}
                    meta={`${k.gestore} · ${k.source === 'gestionale' ? operationLabel(k.tipologia) : k.tipologia}${k.esito ? ` · ${k.esito}` : ''}${originName(k.origin) && ` · ${originName(k.origin)}`}`} note={fmtDate(k.dataContratto)} />
                ))}
              </Section>

              <Section title={tr('Documenti d\'identità in scadenza')} count={data.docs.length} empty={tr('Nessun documento in scadenza.')}>
                {data.docs.map((d) => (
                  <Row key={d.clientId} to={`/clienti/${d.clientId}`} title={d.cliente} contact={d}
                    note={d.scadenza < data.today ? tr('scaduto {{scadenza}}', { scadenza: fmtDate(d.scadenza) }) : fmtDate(d.scadenza)} tone={d.scadenza < data.today ? 'font-medium text-rose-700' : 'text-slate-700'} />
                ))}
              </Section>

              <Section title={tr('Cambi di stato, ultimi 7 giorni')} count={data.changes.length} empty={tr('Nessun cambio di stato dal portale.')} link={{ to: '/pratiche/portale', label: tr('Stato sul portale') }}>
                {data.changes.map((c) => (
                  <Row key={c.id} to={c.clientId ? `/clienti/${c.clientId}` : null} title={c.cliente}
                    meta={[c.gestore, c.tipologia, `${c.da} → ${c.a}`, originName(c.origin)].filter(Boolean).join(' · ')} note={fmtDate(c.quando?.slice(0, 10))} />
                ))}
              </Section>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
