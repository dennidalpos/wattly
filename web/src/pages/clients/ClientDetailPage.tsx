import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { Check, ChevronDown, Copy, FileText, Trash2 } from 'lucide-react';
import { api } from '../../api/client';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { ContactBar, EmailLink, PhoneLinks } from '../../components/records/ContactLinks';
import { callNumber } from '@shared/contact';
import { clientJourney } from '@shared/client-journey';
import { localDay } from '@shared/local-day';
import { TagChips } from '../../components/records/ClientTags';
import { ClientTypeLabel } from '../../components/records/StatusBadge';
import { Breadcrumbs } from '../../components/layout/Breadcrumbs';
import { useTopBar } from '../../context/TopBarContext';
import { Menu, MenuItem, Button, buttonClass, LoadError, PageSkeleton, TabBar, tabClass, useAllowLeave, useGuardedLink, useToast, useUnsavedChanges, useUnsavedLabels } from '../../components/ui';
import { fmtDate } from '../../lib/format';
import { copyText } from '../../lib/clipboard';
import { useLatest } from '../../lib/useLatest';
import { ClientAnagraficaTab } from './ClientAnagraficaTab';
import type { ContactWarning } from '../../components/records/SharedContactNote';
import { ClientContractsTab, type MandateOpt, type SupplierOpt } from './ClientContractsTab';
import { ClientMediaTab } from './ClientMediaTab';
import { ClientSupplyTab } from './ClientSupplyTab';
import { ClientTimelineTab } from './ClientTimelineTab';
import type { ClientCallback } from '../../components/records/ContactOutcome';
import { ClientIssues } from './ClientIssues';
import { PageNotFound } from '../../components/layout/PageNotFound';
import { useFromHere, useNavigationTrail } from '../../context/NavigationTrailContext';
import { usePortal } from '../../context/PortalContext';
import { tr } from '../../i18n';

/** Linguette della scheda cliente e segmento dell'indirizzo (/clienti/12/pratiche); l'anagrafica non ha segmento. */
const TABS = ['anagrafica', 'utenze', 'pratiche', 'allegati', 'cronologia'] as const;
type ClientTab = (typeof TABS)[number];

interface ClientDetailResponse {
  client: Record<string, any>;
  contactWarnings: ContactWarning[];
  agent: { id: number; fullName: string } | null;
  supplyPoints: Array<Record<string, any>>;
  contracts: Array<Record<string, any>>;
  timeline: Array<Record<string, any>>;
  callbacks: ClientCallback[];
  media: Array<Record<string, any>>;
  expiryWarningDays?: number;
  /** Falso senza moduli PDA installati: «Compila PDA» non c'è */
  pdaAvailable?: boolean;
}

/** Telefono fisso del cliente: per un privato prima quello di casa, per gli altri prima quello aziendale. */
const landlineOf = (c: Record<string, any>): string =>
  (c.clientType === 'PRIVATE' ? c.telefonoFisso || c.telAziendale : c.telAziendale || c.telefonoFisso) || '';

/** I dati di adesso, con i campi che nel modulo sono cambiati rispetto a `before`. */
const keepEdits = (form: Record<string, any>, before: Record<string, any>, now: Record<string, any>) => ({
  ...now,
  ...Object.fromEntries(Object.entries(form).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(before[k])))
});

/**
 * Scheda cliente: intestazione, linguette e dati comuni; ogni linguetta è in `pages/client/`.
 * Le linguette con un modulo restano montate (nascoste con `hidden`): passando da una all'altra ciò che si è
 * scritto non si perde, e le modifiche non salvate continuano a essere segnalate.
 */
export function ClientDetailPage() {
  const { id, tab: tabParam } = useParams();
  const toast = useToast();
  const clientId = Number(id);
  const navigate = useNavigate();
  const location = useLocation();
  const guardLink = useGuardedLink();
  const topBar = useTopBar();
  const [data, setData] = useState<ClientDetailResponse | null>(null);
  const [form, setForm] = useState<Record<string, any>>({});
  /** Ultima versione salvata del cliente, per riconoscere i campi modificati quando si ricarica. */
  const savedRef = useRef<Record<string, any> | null>(null);
  savedRef.current = data?.client ?? null;
  const [suppliers, setSuppliers] = useState<SupplierOpt[]>([]);
  const [mandates, setMandates] = useState<MandateOpt[]>([]);
  // Scheda nell'indirizzo (lotto v11, U1): ricaricando la pagina o tornando indietro resta quella aperta.
  const tab: ClientTab = (TABS as readonly string[]).includes(tabParam || '') ? (tabParam as ClientTab) : 'anagrafica';
  const setTab = (t: ClientTab) => navigate(t === 'anagrafica' ? `/clienti/${id}` : `/clienti/${id}/${t}`, { state: location.state });
  /** Campi e allegati dell'anagrafica da correggere o completare: lo stesso numero dell'avviso nella linguetta */
  const [anagraficaTodo, setAnagraficaTodo] = useState(0);
  const [copiedCrm, setCopiedCrm] = useState(false);

  const startLoad = useLatest();
  const load = async () => {
    const isLast = startLoad();
    const [res, supRes] = await Promise.all([
      api<ClientDetailResponse>(`/api/clients/${id}`),
      api<{ suppliers: SupplierOpt[] }>('/api/suppliers')
    ]);
    if (!isLast()) return; // è già partita una rilettura più recente
    // Ricarica dopo un'utenza, una nota o una pratica: i campi dell'anagrafica cambiati e non salvati restano come scritti
    const before = savedRef.current;
    setForm((prev) => (!before || before.id !== res.client.id ? res.client : keepEdits(prev, before, res.client)));
    setData(res);
    // Mandati attivi dell'agente che ha in carico il cliente (la pratica si collega a uno di questi)
    api<{ mandates: MandateOpt[] }>(`/api/mandates/choices?active=1&userId=${res.client.assignedAgentId}`)
      .then((r) => { if (isLast()) setMandates(r.mandates); })
      .catch(() => { if (isLast()) setMandates([]); });
    setSuppliers(supRes.suppliers);
  };

  /** Dopo un salvataggio: i dati sono già al sicuro, quindi se la scheda non si rilegge lo si dice senza far ripetere l'operazione. */
  const reload = async () => {
    try { await load(); } catch (e) { toast.error(tr('Le modifiche sono salvate, ma la scheda non si è aggiornata: ricarica la pagina. ({{message}})', { message: (e as Error).message })); }
  };

  const [error, setError] = useState('');
  const firstLoad = () => { setError(''); load().catch((e) => setError((e as Error).message)); };
  useEffect(firstLoad, [id]); // eslint-disable-line react-hooks/exhaustive-deps -- si ricarica solo cambiando cliente

  const confirm = useConfirm();
  const { hasPortals } = usePortal();
  const allowLeave = useAllowLeave();
  const removeClient = async () => {
    if (!data) return;
    const { client, supplyPoints, contracts, media, timeline } = data;
    const message = [
      tr('Con il cliente vengono eliminati: {{list}}.', { list: [
        tr('Forniture ({{n}})', { n: supplyPoints.length }), tr('Pratiche ({{n}})', { n: contracts.length }), tr('Note ({{n}})', { n: timeline.length }), tr('Allegati ({{n}})', { n: media.length })
      ].join(', ') }),
      tr('Non si può annullare. I file degli allegati restano sul server, nella cartella degli allegati eliminati.'),
      ...(hasPortals && contracts.some((c) => c.fromPortal) ? [tr('Ha pratiche arrivate dal portale: al prossimo aggiornamento possono tornare.')] : [])
    ].join('\n');
    if (!(await confirm({ title: tr('Eliminare {{name}}?', { name: client.displayName }), message, confirmLabel: tr('Elimina cliente'), danger: true }))) return;
    try {
      await api(`/api/clients/${clientId}`, { method: 'DELETE' });
      toast.success(tr('Cliente eliminato.'));
      allowLeave();
      void navigate('/clienti');
    } catch (e) { toast.error(tr('Cliente non eliminato: {{message}}', { message: (e as Error).message })); }
  };

  const copyForPortal = async () => {
    if (!data) return;
    const c = form;
    const tel = landlineOf(c);
    const lines = [
      tr('CLIENTE: {{displayName}}', { displayName: c.displayName || '' }),
      tr('TIPO: {{clientType}}', { clientType: c.clientType }),
      c.codiceFiscale ? tr('CF: {{codiceFiscale}}', { codiceFiscale: c.codiceFiscale }) : '',
      c.cfAzienda && c.cfAzienda !== c.codiceFiscale && c.cfAzienda !== c.partitaIva ? tr('CF Cond./Azienda: {{cf}}', { cf: c.cfAzienda }) : '',
      c.studioAmmNome ? tr('STUDIO AMM.: {{studio}}', { studio: c.studioAmmNome }) : '',
      c.numUnitaImmobiliari != null ? tr('UNITÀ IMM.: {{n}}', { n: c.numUnitaImmobiliari }) : '',
      c.partitaIva ? tr('P.IVA: {{partitaIva}} | ATECO: {{ateco}} | SDI: {{sdi}}', { partitaIva: c.partitaIva, ateco: c.ateco || '', sdi: c.sdi || '' }) : '',
      tr('CELL: {{cellulare}} | EMAIL: {{email}} | PEC: {{pec}}', { cellulare: c.cellulare || c.rappCellulare || '', email: c.email || c.emailAmm || '', pec: c.pec || '' }),
      tel ? tr('TEL: {{tel}}', { tel }) : '',
      (() => {
        const ril = fmtDate(c.docRilascio || c.rappDocRilascio);
        const scad = fmtDate(c.docScadenza || c.rappDocScadenza);
        const dates = [ril !== '—' ? tr('RIL: {{v}}', { v: ril }) : '', scad !== '—' ? tr('SCAD: {{v}}', { v: scad }) : ''].filter(Boolean).join(' · ');
        return tr('DOC: {{docTipo}} {{docNumero}}{{dates}}', { docTipo: c.docTipo || c.rappDocTipo || '', docNumero: c.docNumero || c.rappDocNumero || '', dates: dates ? ` (${dates})` : '' });
      })(),
      tr('INDIRIZZO: {{residenzaVia}} {{residenzaCiv}}, {{residenzaCap}} {{residenzaComune}} ({{residenzaProv}})', { residenzaVia: c.residenzaVia || '', residenzaCiv: c.residenzaCiv || '', residenzaCap: c.residenzaCap || '', residenzaComune: c.residenzaComune || '', residenzaProv: c.residenzaProv || '' }),
      tr('IBAN: {{iban}}', { iban: c.iban || '' }),
      ...data.supplyPoints.map((sp) => tr('{{commodity}}: {{code}} | Uscente: {{fornitoreAttuale}} | Consumo: {{consumoAnnuo}} | Potenza: {{potenzaImpegnataKw}}', { commodity: sp.commodity, code: sp.code || 'N/D', fornitoreAttuale: sp.fornitoreAttuale || '', consumoAnnuo: sp.consumoAnnuo || '', potenzaImpegnataKw: sp.potenzaImpegnataKw || '' }))
    ].filter(Boolean);
    if (!(await copyText(lines.join('\n')))) { toast.error(tr('Copia non riuscita: il browser non lo consente.')); return; }
    setCopiedCrm(true);
    setTimeout(() => setCopiedCrm(false), 2000);
  };

  // Modifiche non salvate dell'anagrafica (lotto v11, U2)
  const dirty = useMemo(() => data != null && JSON.stringify(form) !== JSON.stringify(data.client), [form, data]);
  // Ambito: tutta la scheda, così le linguette (che non perdono i dati) non chiedono conferma
  useUnsavedChanges(`client-${id}`, dirty, `/clienti/${id}`, tr('Anagrafica'));
  // Linguette con modifiche non salvate (D16): pallino accanto al nome; i moduli dichiarano il nome della linguetta
  const unsaved = useUnsavedLabels();
  const fromHere = useFromHere();
  const { setCurrentLabel } = useNavigationTrail();
  useEffect(() => {
    if (data?.client?.displayName) setCurrentLabel(data.client.displayName);
  }, [data?.client?.displayName, location.pathname]); // eslint-disable-line react-hooks/exhaustive-deps -- aggiorna solo il titolo breadcrumb

  if (tabParam && tabParam !== tab) return <PageNotFound />;
  if (error) {
    return (
      <div className="space-y-3">
        <LoadError message={error} onRetry={firstLoad} />
        <Link to="/clienti" className="text-xs font-semibold text-brand tap-link hover:underline">{tr('Torna all\'elenco clienti')}</Link>
      </div>
    );
  }
  if (!data) return <PageSkeleton label={tr('Caricamento scheda cliente…')} />;

  // Pratica ancora da concludere: la Scheda raccolta dati porta il suo tipo di contatto e la sua esecuzione anticipata
  const journey = clientJourney(data, localDay(), data.expiryWarningDays);
  const sheetTo = `/pratiche/moduli?modulo=scheda&clientId=${id}${['bozza', 'invio', 'attesa'].includes(journey.situation) && journey.contract ? `&pratica=${journey.contract.id}` : ''}`;

  const phone = data.client.cellulare || data.client.rappCellulare;
  const landline = landlineOf(data.client);
  const shownPhone = callNumber(phone, landline) || phone || landline;
  const email = data.client.email || data.client.emailAmm;

  const clientTabs = [
    { key: 'anagrafica', name: tr('Anagrafica'), label: tr('Anagrafica'), state: anagraficaTodo ? 'todo' : 'done' },
    { key: 'utenze', name: tr('Forniture'), label: tr('Forniture ({{n}})', { n: data.supplyPoints.length }), state: journey.steps.utenza },
    { key: 'pratiche', name: tr('Pratiche'), label: tr('Pratiche ({{n}})', { n: data.contracts.length }), state: journey.steps.pratica === 'done' && journey.steps.esito === 'todo' ? 'todo' : journey.steps.pratica },
    { key: 'allegati', name: tr('Allegati'), label: tr('Tutti gli allegati ({{n}})', { n: data.media.length }), state: 'neutral' as const },
    { key: 'cronologia', name: tr('Cronologia'), label: tr('Note e cronologia'), state: 'neutral' as const }
  ];

  const tabBarEl = (
    <TabBar variant={topBar?.tabs ? 'topbar' : 'inline'} role="navigation" aria-label={tr('Scheda cliente')}>
      {clientTabs.map((t) => (
        <button
          key={t.key}
          onClick={() => setTab(t.key as ClientTab)}
          aria-current={tab === t.key ? 'page' : undefined}
          className={tabClass(tab === t.key)}
        >
          {t.label}
          {t.state === 'done' && <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-500" title={tr('Completo')} aria-hidden="true" />}
          {t.state === 'todo' && <span className="inline-block w-1.5 h-1.5 rounded-full bg-amber-500" title={tr('Da completare')} aria-hidden="true" />}
          {unsaved.has(t.name) && <span title={tr('Modifiche non salvate')}><span aria-hidden="true"> •</span><span className="sr-only"> {tr('(modifiche non salvate)')}</span></span>}
        </button>
      ))}
    </TabBar>
  );

  const actionsEl = (
    <div className="flex flex-wrap max-md:flex-nowrap items-center gap-1.5">
      <Button
        size="sm"
        onClick={copyForPortal}
        title={hasPortals ? tr('Copia i dati principali per incollarli nel portale del fornitore') : tr('Copia i dati principali per incollarli dove servono')}
      >
        {copiedCrm ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
        {copiedCrm ? tr('Copiato') : hasPortals ? tr('Copia dati per il portale') : tr('Copia dati cliente')}
      </Button>
      <Link
        to={sheetTo}
        state={fromHere(data.client.displayName)}
        onClick={(e) => guardLink(e, sheetTo)}
        className={buttonClass('secondary', 'sm')}
      >
        <FileText className="w-3.5 h-3.5" />
        {tr('Scheda raccolta dati')}
      </Link>
      <Menu label={tr('Altre azioni')} variant="secondary" size="sm" trigger={<>{tr('Altre azioni')} <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" /></>}>
        <MenuItem danger onClick={() => void removeClient()} icon={<Trash2 className="w-4 h-4" aria-hidden="true" />}>{tr('Elimina cliente')}</MenuItem>
      </Menu>
    </div>
  );

  return (
    <div className="space-y-4">
      <Breadcrumbs fallbackBack={{ path: '/clienti', label: tr('Clienti') }} currentLabel={data.client.displayName} />
      {topBar?.title ? createPortal(
        <div className="flex items-center gap-2 min-w-0">
          <h1 className="min-w-0 text-base md:text-lg font-semibold leading-tight text-slate-900 truncate" title={data.client.displayName}>{data.client.displayName}</h1>
          <span className="max-2xl:hidden text-xs text-muted truncate max-w-[34%]">
            <ClientTypeLabel type={data.client.clientType} /> · {tr('Agente titolare:')} {data.agent?.fullName || 'N/D'}
          </span>
        </div>,
        topBar.title
      ) : (
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-xl font-semibold text-slate-900 break-words">{data.client.displayName}</h1>
            <p className="text-xs text-muted">
              <ClientTypeLabel type={data.client.clientType} /> · {tr('Agente titolare:')} {data.agent?.fullName || 'N/D'}
            </p>
          </div>
          {actionsEl}
        </div>
      )}
      {topBar?.actions && createPortal(actionsEl, topBar.actions)}
      {topBar?.tabs ? createPortal(tabBarEl, topBar.tabs) : tabBarEl}

      <div className="text-xs flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="2xl:hidden text-muted">
          <ClientTypeLabel type={data.client.clientType} /> · {tr('Agente titolare:')} {data.agent?.fullName || 'N/D'}
        </span>
        {shownPhone && <span><PhoneLinks value={shownPhone} client={{ clientId, name: data.client.displayName, consent: data.client, onLogged: () => void reload() }} /></span>}
        <EmailLink value={email} />
        <TagChips value={data.client.tags} />
        <span className="-ml-1.5 max-md:-ml-2"><ContactBar clientId={clientId} name={data.client.displayName} consent={data.client} phone={phone} landline={landline} email={email} onLogged={() => void reload()} /></span>
      </div>

      <ClientIssues clientId={clientId} data={data} />

      <div hidden={tab !== 'anagrafica'}>
        <ClientAnagraficaTab suppliers={suppliers}
          key={clientId}
          clientId={clientId}
          form={form}
          setForm={setForm}
          dirty={dirty}
          onReset={() => setForm(data.client)}
          onSaved={(client, contactWarnings, sent) => { setForm((prev) => keepEdits(prev, sent, client)); setData((prev) => (prev ? { ...prev, client, contactWarnings } : prev)); }}
          // Un recapito cambiato e non ancora salvato non ha più l'avviso di prima
          contactWarnings={(data.contactWarnings || []).filter((w) => form[w.field] === data.client[w.field])}
          media={data.media}
          hasActiveContract={data.contracts.some((c) => c.operationType !== 'STORICO_BOLLETTA' && !['KO', 'SUPERATO', 'CHIUSO'].includes(c.status))}
          onMediaChanged={reload}
          onTodo={setAnagraficaTodo}
        />
      </div>
      <div hidden={tab !== 'utenze'}>
        <ClientSupplyTab key={clientId} client={data.client} supplyPoints={data.supplyPoints} media={data.media} onChanged={reload} />
      </div>
      <div hidden={tab !== 'pratiche'}>
        <ClientContractsTab key={clientId} clientId={clientId} client={data.client} contracts={data.contracts} supplyPoints={data.supplyPoints} media={data.media} suppliers={suppliers} mandates={mandates} warnDays={data.expiryWarningDays} withPda={data.pdaAvailable !== false} onChanged={reload} />
      </div>
      <div hidden={tab !== 'cronologia'}>
        <ClientTimelineTab key={clientId} clientId={clientId} timeline={data.timeline} callbacks={data.callbacks} supplyPoints={data.supplyPoints} onChanged={reload} />
      </div>
      {tab === 'allegati' && <ClientMediaTab clientId={clientId} media={data.media} supplyPoints={data.supplyPoints} contracts={data.contracts} suppliers={suppliers} onChanged={reload} />}
    </div>
  );
}
