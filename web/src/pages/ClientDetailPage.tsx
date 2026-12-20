import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Check, Copy, FileText } from 'lucide-react';
import { api } from '../api/client';
import { EmailLink, PhoneLinks } from '../components/ContactLinks';
import { ClientTypeBadge } from '../components/StatusBadge';
import { LoadError, PageSkeleton, useGuardedLink, useUnsavedChanges, useUnsavedLabels, useToast } from '../components/ui';
import { fmtDate } from '../lib/format';
import { copyText } from '../lib/clipboard';
import { ClientAnagraficaTab } from './client/ClientAnagraficaTab';
import { ClientContractsTab, type MandateOpt, type SupplierOpt } from './client/ClientContractsTab';
import { ClientMediaTab } from './client/ClientMediaTab';
import { ClientSupplyTab } from './client/ClientSupplyTab';
import { ClientTimelineTab } from './client/ClientTimelineTab';
import { tr } from '../i18n';

/** Linguette della scheda cliente e segmento dell'indirizzo (/clienti/12/pratiche); l'anagrafica non ha segmento. */
const TABS = ['anagrafica', 'utenze', 'pratiche', 'cronologia', 'allegati'] as const;
type ClientTab = (typeof TABS)[number];

interface ClientDetailResponse {
  client: Record<string, any>;
  agent: { id: number; fullName: string; email: string } | null;
  supplyPoints: Array<Record<string, any>>;
  contracts: Array<Record<string, any>>;
  timeline: Array<Record<string, any>>;
  media: Array<Record<string, any>>;
}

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
  const guardLink = useGuardedLink();
  const [data, setData] = useState<ClientDetailResponse | null>(null);
  const [form, setForm] = useState<Record<string, any>>({});
  /** Ultima versione salvata del cliente, per riconoscere i campi modificati quando si ricarica. */
  const savedRef = useRef<Record<string, any> | null>(null);
  savedRef.current = data?.client ?? null;
  const [suppliers, setSuppliers] = useState<SupplierOpt[]>([]);
  const [mandates, setMandates] = useState<MandateOpt[]>([]);
  // Scheda nell'indirizzo (lotto v11, U1): ricaricando la pagina o tornando indietro resta quella aperta.
  const tab: ClientTab = (TABS as readonly string[]).includes(tabParam || '') ? (tabParam as ClientTab) : 'anagrafica';
  const setTab = (t: ClientTab) => navigate(t === 'anagrafica' ? `/clienti/${id}` : `/clienti/${id}/${t}`);
  const [copiedCrm, setCopiedCrm] = useState(false);

  const load = async () => {
    const [res, supRes] = await Promise.all([
      api<ClientDetailResponse>(`/api/clients/${id}`),
      api<{ suppliers: SupplierOpt[] }>('/api/suppliers')
    ]);
    // Ricarica dopo un'utenza, una nota o una pratica: i campi dell'anagrafica cambiati e non salvati restano come scritti
    const before = savedRef.current;
    setForm((prev) => {
      if (!before || before.id !== res.client.id) return res.client;
      const edited = Object.keys(prev).filter((k) => JSON.stringify(prev[k]) !== JSON.stringify(before[k]));
      return { ...res.client, ...Object.fromEntries(edited.map((k) => [k, prev[k]])) };
    });
    setData(res);
    // Mandati attivi dell'agente che ha in carico il cliente (la pratica si collega a uno di questi)
    api<{ mandates: MandateOpt[] }>(`/api/mandates?active=1&userId=${res.client.assignedAgentId}`)
      .then((r) => setMandates(r.mandates))
      .catch(() => setMandates([]));
    setSuppliers(supRes.suppliers);
  };

  const [error, setError] = useState('');
  const firstLoad = () => { setError(''); load().catch((e) => setError((e as Error).message)); };
  useEffect(firstLoad, [id]);

  const copyForPortal = async () => {
    if (!data) return;
    const c = form;
    const lines = [
      tr('CLIENTE: {{displayName}}', { displayName: c.displayName || '' }),
      tr('TIPO: {{clientType}}', { clientType: c.clientType }),
      c.codiceFiscale ? tr('CF: {{codiceFiscale}}', { codiceFiscale: c.codiceFiscale }) : '',
      c.partitaIva ? tr('P.IVA: {{partitaIva}} | ATECO: {{ateco}} | SDI: {{sdi}}', { partitaIva: c.partitaIva, ateco: c.ateco || '', sdi: c.sdi || '' }) : '',
      tr('CELL: {{cellulare}} | EMAIL: {{email}} | PEC: {{pec}}', { cellulare: c.cellulare || c.rappCellulare || '', email: c.email || c.emailAmm || '', pec: c.pec || '' }),
      tr('DOC: {{docTipo}} {{docNumero}} (SCAD: {{v}})', { docTipo: c.docTipo || c.rappDocTipo || '', docNumero: c.docNumero || c.rappDocNumero || '', v: fmtDate(c.docScadenza || c.rappDocScadenza) === '—' ? '' : fmtDate(c.docScadenza || c.rappDocScadenza) }),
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

  if (error) {
    return (
      <div className="space-y-3">
        <LoadError message={error} onRetry={firstLoad} />
        <Link to="/clienti" className="text-xs font-bold text-sky-800 hover:underline">{tr('Torna all\'elenco clienti')}</Link>
      </div>
    );
  }
  if (!data) return <PageSkeleton label={tr('Caricamento scheda cliente…')} />;

  const phone = data.client.cellulare || data.client.rappCellulare;
  const email = data.client.email || data.client.emailAmm;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link to="/clienti" onClick={(e) => guardLink(e, '/clienti')} aria-label={tr('Torna all\'elenco clienti')} title={tr('Torna all\'elenco clienti')} className="p-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700">
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-xl font-extrabold text-slate-900">{data.client.displayName}</h1>
              <ClientTypeBadge type={data.client.clientType} />
            </div>
            <p className="text-xs text-slate-500">
              {tr('Agente titolare:')} <span className="font-semibold text-slate-700">{data.agent?.fullName || 'N/D'}</span>
            </p>
            {(phone || email) && <p className="mt-0.5 text-xs flex flex-wrap gap-x-3 gap-y-1"><span><PhoneLinks value={phone} /></span><EmailLink value={email} /></p>}
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={copyForPortal}
            title={tr('Copia i dati principali per incollarli nel portale del fornitore')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer"
          >
            {copiedCrm ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
            {copiedCrm ? tr('Copiato') : tr('Copia dati')}
          </button>
          <Link
            to={`/offerte/pda?clientId=${id}`}
            onClick={(e) => guardLink(e, `/offerte/pda?clientId=${id}`)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold"
          >
            <FileText className="w-4 h-4" />
            {tr('Compila PDA')}
          </Link>
          <Link
            to={`/offerte/modulo?clientId=${id}`}
            onClick={(e) => guardLink(e, `/offerte/modulo?clientId=${id}`)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-bold"
          >
            <FileText className="w-4 h-4" />
            {tr('Scheda raccolta dati')}
          </Link>
        </div>
      </div>

      {/* Linguette */}
      <div className="border-b border-slate-200 flex gap-1 overflow-x-auto overflow-y-hidden scrollbar-none lg:flex-wrap lg:overflow-visible">
        {[
          { key: 'anagrafica', name: tr('Anagrafica'), label: tr('Anagrafica') },
          { key: 'utenze', name: tr('Utenze'), label: tr('Utenze ({{n}})', { n: data.supplyPoints.length }) },
          { key: 'pratiche', name: tr('Pratiche'), label: tr('Pratiche ({{n}})', { n: data.contracts.length }) },
          { key: 'cronologia', name: tr('Cronologia'), label: tr('Note e cronologia') },
          { key: 'allegati', name: tr('Allegati'), label: tr('Tutti gli allegati ({{n}})', { n: data.media.length }) }
        ].map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key as ClientTab)}
            aria-current={tab === t.key ? 'page' : undefined}
            className={`px-4 py-2.5 text-xs font-bold whitespace-nowrap shrink-0 border-b-2 transition cursor-pointer ${
              tab === t.key ? 'border-sky-800 text-sky-900 bg-white' : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            {t.label}
            {unsaved.has(t.name) && <span title={tr('Modifiche non salvate')}><span aria-hidden="true"> •</span><span className="sr-only"> {tr('(modifiche non salvate)')}</span></span>}
          </button>
        ))}
      </div>

      <div hidden={tab !== 'anagrafica'}>
        <ClientAnagraficaTab
          key={clientId}
          clientId={clientId}
          form={form}
          setForm={setForm}
          dirty={dirty}
          onReset={() => setForm(data.client)}
          onSaved={(client) => { setForm(client); setData((prev) => (prev ? { ...prev, client } : prev)); }}
          media={data.media}
          onMediaChanged={load}
        />
      </div>
      <div hidden={tab !== 'utenze'}>
        <ClientSupplyTab key={clientId} clientId={clientId} supplyPoints={data.supplyPoints} media={data.media} onChanged={load} />
      </div>
      <div hidden={tab !== 'pratiche'}>
        <ClientContractsTab key={clientId} clientId={clientId} contracts={data.contracts} supplyPoints={data.supplyPoints} media={data.media} suppliers={suppliers} mandates={mandates} onChanged={load} />
      </div>
      <div hidden={tab !== 'cronologia'}>
        <ClientTimelineTab key={clientId} clientId={clientId} timeline={data.timeline} supplyPoints={data.supplyPoints} onChanged={load} />
      </div>
      {tab === 'allegati' && <ClientMediaTab clientId={clientId} media={data.media} supplyPoints={data.supplyPoints} contracts={data.contracts} onChanged={load} />}
    </div>
  );
}
