import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertOctagon, ArrowRight, CalendarClock, CheckCircle2, FileUp, IdCard, Phone, RefreshCw, Sparkles, UserPlus } from 'lucide-react';
import { api, can, type UserInfo } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { fmtDate, fmtDateTime, usePortal } from '../context/PortalContext';
import { isPhone, phoneNumbers, telHref } from '../components/ContactLinks';
import { operationLabel } from '../components/StatusBadge';
import { LoadError, PageSkeleton } from '../components/ui';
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
  ko: Array<{ id: number; clientId: number | null; cliente: string; gestore: string; tipologia: string; stato: string; esito: string | null; dataContratto: string | null; podPdr: string | null; source: 'portale' | 'gestionale' }>;
  koCount: number;
  expiringCount: number;
  changes: Array<{ id: number; clientId: number | null; cliente: string; gestore: string; tipologia: string; da: string; a: string; quando: string }>;
  expiring: Array<{ id: number; clientId: number; cliente: string; cellulare: string | null; fornitore: string; offerta: string | null; commodity: string; scadenza: string; podPdr: string | null }>;
  expiredCount: number;
  docs: Array<{ clientId: number; cliente: string; scadenza: string }>;
  openOnPortal: number;
  cteExpiring: number;
}

function Section({ icon, title, count, tone, children, link }: { icon: React.ReactNode; title: string; count: number; tone: string; children: React.ReactNode; link?: { to: string; label: string } }) {
  return (
    <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <header className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <span className={`p-1.5 rounded-lg ${tone}`}>{icon}</span>
          <h2 className="text-sm font-extrabold text-slate-900">{title}</h2>
          <span className="text-xs font-bold text-slate-500" aria-label={tr('{{n}} elementi', { n: count })}>{count}</span>
        </div>
        {link && <Link to={link.to} className="shrink-0 text-xs font-bold text-sky-700 hover:underline inline-flex items-center gap-1"> {link.label} <ArrowRight className="w-3 h-3" /></Link>}
      </header>
      {count === 0 ? <p className="px-4 py-5 text-xs text-slate-500">{tr('Niente da fare qui.')}</p> : <div className="divide-y divide-slate-100 max-h-[360px] overflow-y-auto">{children}</div>}
    </section>
  );
}

function Row({ to, title, meta, badge, badgeTone, phone }: { phone?: string | null; to?: string | null; title: string; meta: string; badge?: string; badgeTone?: string }) {
  const body = (
    <div className="px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-slate-50">
      <div className="min-w-0">
        <div className="text-xs font-bold text-slate-900 truncate">{title}</div>
        <div className="text-xs text-slate-500 truncate">{meta}</div>
      </div>
      {badge && <span className={`shrink-0 text-xs font-bold px-2 py-0.5 rounded-full ${badgeTone || 'bg-slate-100 text-slate-700'}`}>{badge}</span>}
    </div>
  );
  const main = to ? <Link to={to} className="block">{body}</Link> : body;
  const number = phoneNumbers(phone).find(isPhone);
  if (!number) return main;
  return (
    <div className="flex items-center hover:bg-slate-50">
      <div className="flex-1 min-w-0">{main}</div>
      <a href={telHref(number)} title={tr('Chiama {{phone}}', { phone: number })} aria-label={tr('Chiama {{title}}: {{phone}}', { title, phone: number })} className="shrink-0 mr-3 p-2 rounded-lg border border-slate-300 bg-white text-sky-800 hover:bg-sky-50">
        <Phone className="w-4 h-4" aria-hidden="true" />
      </a>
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
    ...(isAdmin ? [{ done: setup.orgNameSet, title: tr('Dati dell\'organizzazione'), text: tr('Nome e ragione sociale della mandataria, riportati sulle PDA.'), to: '/impostazioni/organizzazione', cta: tr('Apri Organizzazione') }] : []),
    ...(needsMandates ? [{ done: setup.mandates > 0, title: tr('I tuoi mandati'), text: tr('Con quali fornitori o agenzie lavori: diretto con un fornitore oppure tramite agenzia.'), to: '/impostazioni/mandati', cta: tr('Aggiungi un mandato') }] : []),
    ...(setup.portals > 0 ? [{ done: setup.portalAccounts > 0, title: tr('Portale dell\'agenzia (facoltativo)'), text: tr('Se la tua agenzia ha un portale, collegalo per ricevere stato delle pratiche, provvigioni e modulistica.'), to: '/impostazioni/portale', cta: tr('Collega il portale') }] : []),
    { done: setup.clients > 0, title: tr('I tuoi clienti'), text: tr('Importa l\'elenco che usavi finora (Excel o CSV), oppure crea le schede a mano o da una bolletta.'), to: '/clienti?nuovo=1', cta: tr('Nuovo cliente'), extra: { to: '/strumenti/import-export', label: tr('Importa da Excel/CSV') } }
  ];
  const essentialMissing = (needsMandates && setup.mandates === 0) || setup.clients === 0;
  if (!essentialMissing || hidden) return null;
  const doneCount = steps.filter((s) => s.done).length;
  return (
    <section className="bg-white border border-sky-200 rounded-xl overflow-hidden" aria-labelledby="primi-passi">
      <header className="px-4 py-3 border-b border-sky-100 bg-sky-50/60 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="primi-passi" className="text-sm font-extrabold text-sky-950">{tr('Primi passi')}</h2>
          <p className="text-xs text-sky-900/80">{tr('{{doneCount}} di {{n}} fatti · puoi riprendere in qualsiasi momento da qui.', { doneCount, n: steps.length })}</p>
        </div>
        <button type="button" onClick={() => { localStorage.setItem(SETUP_HIDDEN_KEY, '1'); setHidden(true); }} className="text-xs font-bold text-slate-500 hover:text-slate-800 cursor-pointer">
          {tr('Nascondi')}
        </button>
      </header>
      <ol className="divide-y divide-slate-100">
        {steps.map((s, i) => (
          <li key={s.title} className="px-4 py-3 flex flex-wrap items-center gap-3">
            <span className={`shrink-0 w-6 h-6 rounded-full flex items-center justify-center text-xs font-extrabold ${s.done ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'}`} aria-hidden="true">
              {s.done ? <CheckCircle2 className="w-4 h-4" /> : i + 1}
            </span>
            <div className="min-w-0 flex-1">
              <div className={`text-xs font-bold ${s.done ? 'text-slate-500 line-through' : 'text-slate-900'}`}>{s.title}{s.done && <span className="sr-only"> {tr('(fatto)')}</span>}</div>
              <div className="text-xs text-slate-500">{s.text}</div>
            </div>
            {!s.done && (
              <div className="flex flex-wrap gap-2">
                {'extra' in s && s.extra && (
                  <Link to={s.extra.to} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700">{s.extra.label}</Link>
                )}
                <Link to={s.to} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-sky-800 hover:bg-sky-900 text-white text-xs font-bold">{s.cta} <ArrowRight className="w-3 h-3" /></Link>
              </div>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

export function TodayPage() {
  const { user } = useAuth();
  const { primary, lastFinishedAt } = usePortal();
  const [data, setData] = useState<TodayData | null>(null);

  const [error, setError] = useState('');
  const load = () => {
    setError('');
    api<TodayData>('/api/dashboard/today').then(setData).catch((e) => setError((e as Error).message));
  };
  useEffect(load, [lastFinishedAt]);

  const greeting = new Date().getHours() < 13 ? tr('Buongiorno') : tr('Buonasera');
  const firstName = user?.fullName.split(' ')[0] || '';
  const lastJob = primary?.job && primary.job.status !== 'running' ? primary.job : null;

  // Con sole righe del portale si apre il portale; altrimenti l'elenco delle pratiche, che le comprende
  const koLink = data && data.ko.length > 0 && data.ko.every((k) => k.source === 'portale') ? '/pratiche/portale?gruppo=ko' : '/pratiche/scadenze?status=KO';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold text-slate-900">{greeting}{firstName ? `, ${firstName}` : ''}</h1>
          <p className="text-xs text-slate-500">{tr('Ecco cosa richiede attenzione oggi, {{v}}.', { v: new Date().toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' }) })}</p>
        </div>
        <div className="flex items-center gap-2">
          <Link to="/clienti/nuovo-da-documento" className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700">
            <FileUp className="w-3.5 h-3.5" /> {tr('Da bolletta')}
          </Link>
          <Link to="/clienti?nuovo=1" className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-sky-800 hover:bg-sky-900 text-xs font-bold text-white">
            <UserPlus className="w-3.5 h-3.5" /> {tr('Nuovo cliente')}
          </Link>
        </div>
      </div>

      {data?.setup && user && <GettingStarted setup={data.setup} user={user} />}

      {primary && !primary.account && (!data?.setup || (data.setup.clients > 0 && data.setup.mandates > 0)) && (
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs">
          <strong>{tr('Collega il tuo account {{name}}', { name: primary.name })}</strong> {tr('per ricevere automaticamente stato delle pratiche, provvigioni e modulistica aggiornata.')}{' '}
          <Link to="/impostazioni/portale" className="font-bold underline">{tr('Collega ora')}</Link>
        </div>
      )}

      {lastJob?.result.pratiche && (lastJob.result.pratiche.statusChanges > 0 || lastJob.result.pratiche.createdContracts > 0) && (
        <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 text-sky-900 text-xs flex items-center gap-2">
          <Sparkles className="w-4 h-4" />
          {tr('Ultimo aggiornamento ({{finishedAt}}):', { finishedAt: fmtDateTime(lastJob.finishedAt) })} <strong>{lastJob.result.pratiche.statusChanges}</strong> {tr('cambi di stato,')}{' '}
          <strong>{lastJob.result.pratiche.createdContracts}</strong> {tr('nuove pratiche dal portale.')}
        </div>
      )}

      {error ? <LoadError message={error} onRetry={load} /> : !data ? <PageSkeleton /> : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {[
              { label: tr('Pratiche KO da gestire'), value: data.koCount, tone: 'text-red-700', to: koLink },
              { label: tr('Aperte sul portale'), value: data.openOnPortal, tone: 'text-sky-800', to: '/pratiche/portale?gruppo=lavorazione' },
              { label: tr('Scadenze entro {{horizonDays}} gg', { horizonDays: data.horizonDays }), value: data.expiringCount, tone: 'text-amber-700', to: '/pratiche/scadenze?filter=due' },
              { label: tr('CTE in scadenza (30 gg)'), value: data.cteExpiring, tone: 'text-slate-800', to: '/offerte/modulistica' }
            ].map((k) => (
              <Link key={k.label} to={k.to} className="bg-white border border-slate-200 rounded-xl p-3 hover:border-sky-300">
                <div className={`text-2xl font-extrabold ${k.tone}`}>{k.value}</div>
                <div className="text-xs font-semibold text-slate-500">{k.label}</div>
              </Link>
            ))}
          </div>

          <div className="grid lg:grid-cols-2 items-start gap-4">
            <Section icon={<AlertOctagon className="w-4 h-4 text-red-700" />} tone="bg-red-50" title={tr('Pratiche KO')} count={data.koCount} link={{ to: koLink, label: tr('Tutte') }}>
              {data.ko.map((k) => (
                <Row key={`${k.source}-${k.id}`} to={k.clientId ? `/clienti/${k.clientId}/pratiche` : null} title={k.cliente}
                  meta={`${k.gestore} · ${k.source === 'gestionale' ? operationLabel(k.tipologia) : k.tipologia} · ${fmtDate(k.dataContratto)}${k.esito ? ` · ${k.esito}` : ''}`} badge={k.stato} badgeTone="bg-red-100 text-red-800" />
              ))}
            </Section>

            <Section icon={<CalendarClock className="w-4 h-4 text-amber-700" />} tone="bg-amber-50" title={tr('Clienti da ricontattare (scadenze)')} count={data.expiringCount} link={{ to: '/pratiche/scadenze?filter=due', label: tr('Scadenzario') }}>
              {data.expiring.map((e) => (
                <Row key={e.id} to={`/clienti/${e.clientId}`} title={e.cliente} phone={e.cellulare}
                  meta={`${tr(e.commodity)} ${e.fornitore}${e.offerta ? ` · ${e.offerta}` : ''}`}
                  badge={e.scadenza < data.today ? tr('scaduta {{scadenza}}', { scadenza: fmtDate(e.scadenza) }) : fmtDate(e.scadenza)}
                  badgeTone={e.scadenza < data.today ? 'bg-red-100 text-red-800' : 'bg-amber-100 text-amber-800'} />
              ))}
            </Section>

            <Section icon={<RefreshCw className="w-4 h-4 text-sky-700" />} tone="bg-sky-50" title={tr('Cambi di stato (ultimi 7 giorni)')} count={data.changes.length} link={{ to: '/pratiche/portale', label: tr('Stato pratiche') }}>
              {data.changes.map((c) => (
                <Row key={c.id} to={c.clientId ? `/clienti/${c.clientId}` : null} title={c.cliente}
                  meta={`${c.gestore} · ${c.tipologia} · ${c.da} → ${c.a}`} badge={fmtDate(c.quando?.slice(0, 10))} />
              ))}
            </Section>

            <Section icon={<IdCard className="w-4 h-4 text-violet-700" />} tone="bg-violet-50" title={tr('Documenti d\'identità in scadenza')} count={data.docs.length}>
              {data.docs.map((d) => (
                <Row key={d.clientId} to={`/clienti/${d.clientId}`} title={d.cliente} meta={tr('Aggiorna il documento nella scheda cliente')}
                  badge={fmtDate(d.scadenza)} badgeTone={d.scadenza < data.today ? 'bg-red-100 text-red-800' : 'bg-violet-100 text-violet-800'} />
              ))}
            </Section>
          </div>
        </>
      )}
    </div>
  );
}
