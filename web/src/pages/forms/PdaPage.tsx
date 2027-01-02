import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertTriangle, Download, Eye, RotateCcw, Save } from 'lucide-react';
import { missingPda } from '@shared/missing-data';
import { api, ApiError, baseHeaders, request, saveAs } from '../../api/client';
import { AgentWarningsBanner } from '../../components/records/AgentWarningsBanner';
import { Breadcrumbs } from '../../components/layout/Breadcrumbs';
import { SupplierLogo } from '../../components/suppliers/SupplierLogo';
import { FilePreview, pdfEditsKey } from '../../components/files/FilePreview';
import { useConfirmMissing } from '../../components/records/useConfirmMissing';
import { affiliationName, type Affiliation } from '../../lib/affiliations';
import { fileNameFrom } from '../../lib/download-name';
import { EXAMPLE } from '../../lib/examples';
import { Checkbox, Button, Field, Input, SearchInput, Select, useConfirmLeave, useFormSnapshot, useToast, CardHeader, Notice, cardClass } from '../../components/ui';
import { tr } from '../../i18n';
import { countSupplies } from '../../lib/format';

interface PdaTemplateMeta {
  id: string;
  supplierSlug: string;
  supplierLabel: string;
  label: string;
  segment: 'privati' | 'business';
  commodities: Array<'LUCE' | 'GAS'>;
  mode: 'acroform' | 'overlay';
  singleSupplyAddress?: boolean;
  notes: string[];
  sourceFileName: string;
  available: boolean;
  /** Superata da un documento nuovo, cambiato o ritirato: non si sceglie, `message` dice perché e che cosa fare */
  version?: { superseded: boolean; message: string };
}

const isUsable = (t: PdaTemplateMeta): boolean => !t.version?.superseded;
/** Nome della PDA senza quello del fornitore, che è già scritto sopra. */
const shortLabel = (t: PdaTemplateMeta): string => t.label.replace(`${t.supplierLabel} – `, '').replace(/^.* – /, '');

interface ClientRow {
  id: number;
  displayName: string;
  clientType: string;
  codiceFiscale?: string | null;
  partitaIva?: string | null;
  podPdrList?: string | null;
}

interface PdaContextResponse {
  client: { id: number; displayName: string; clientType: string };
  supplyPoints: Array<{ id: number; commodity: 'LUCE' | 'GAS'; code: string | null; comune: string | null; fornitoreAttuale: string | null }>;
  contracts: Array<{ id: number; supplierName: string; supplierSlug: string | null; offerName: string | null; commodity: string; supplyPointId: number | null; status: string; signDate: string | null; affiliation: Affiliation | null }>;
  /** Per fornitore, quelle con cui l'agente lo vende oggi */
  affiliations: Record<string, Affiliation[]>;
}

type PdaValue = string | boolean | null | undefined;
interface FieldLabel { key: string; label: string; group: string; kind?: 'bool' }

const GROUP_ORDER = ['Intestatario', 'Azienda', 'Condominio', 'Contatti', 'Indirizzo', 'Pagamento', 'Luce', 'Gas', 'Consensi', 'Agente'];
const BUSINESS_ONLY_PDA_KEYS = new Set(['piva', 'ateco', 'rea', 'settoreMerceologico', 'formaGiuridica']);

/** Esempi per i dati della PDA (nomi di `PDA_FIELD_LABELS` sul server). */
const PDA_EXAMPLE: Record<string, string> = {
  cognome: EXAMPLE.cognome, nome: EXAMPLE.nome, cf: EXAMPLE.codiceFiscale, sesso: EXAMPLE.sesso, nascitaComune: EXAMPLE.comune, nascitaProv: EXAMPLE.provincia,
  docNumero: EXAMPLE.documento, docEmessoDa: EXAMPLE.emessoDa, ragioneSociale: EXAMPLE.ragioneSociale, piva: EXAMPLE.partitaIva, cfAzienda: EXAMPLE.cfAzienda,
  sdi: EXAMPLE.sdi, ateco: EXAMPLE.ateco, settoreMerceologico: EXAMPLE.settore, rea: EXAMPLE.rea, rappCf: EXAMPLE.rappCf,
  rappResCap: EXAMPLE.cap, rappResComune: EXAMPLE.comune, rappResProv: EXAMPLE.provincia, rappDocNumero: EXAMPLE.documento, rappDocEmessoDa: EXAMPLE.emessoDa,
  email: EXAMPLE.email, pec: EXAMPLE.pec, cellulare: EXAMPLE.cellulare, telefono: EXAMPLE.telefono, telAziendale: EXAMPLE.telefono,
  resVia: EXAMPLE.via, resCivico: EXAMPLE.civico, resCap: EXAMPLE.cap, resComune: EXAMPLE.comune, resProv: EXAMPLE.provincia, iban: EXAMPLE.iban, sepaCf: EXAMPLE.codiceFiscale,
  pod: EXAMPLE.pod, offertaLuce: EXAMPLE.offerta, luceVia: EXAMPLE.via, luceCivico: EXAMPLE.civico, luceCap: EXAMPLE.cap, luceComune: EXAMPLE.comune, luceProv: EXAMPLE.provincia,
  pdr: EXAMPLE.pdr, offertaGas: EXAMPLE.offerta, gasVia: EXAMPLE.via, gasCivico: EXAMPLE.civico, gasCap: EXAMPLE.cap, gasComune: EXAMPLE.comune, gasProv: EXAMPLE.provincia
};

function readWarnings(res: Response): string[] {
  try {
    const h = res.headers.get('X-Pda-Warnings');
    return h ? JSON.parse(decodeURIComponent(h)) as string[] : [];
  } catch {
    return [];
  }
}

/** Compilazione della PDA di un fornitore. Il cliente sta nell'indirizzo. */
export function PdaPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [templates, setTemplates] = useState<PdaTemplateMeta[]>([]);
  const [clientQuery, setClientQuery] = useState('');
  const [clientHits, setClientHits] = useState<ClientRow[]>([]);
  const clientId = Number(searchParams.get('clientId')) || null;
  const [ctx, setCtx] = useState<PdaContextResponse | null>(null);
  const [templateId, setTemplateId] = useState('');
  /** Fornitura scelta nella pagina; vuota = quella proposta */
  const [chosenSp, setChosenSp] = useState({ LUCE: '', GAS: '' });
  /** Pratica da cui nasce la PDA: la sua fornitura, la sua offerta, la sua agenzia e il suo codice agente */
  const fromContract = Number(searchParams.get('pratica'));
  const [affiliation, setAffiliation] = useState({ scope: '', key: '' });
  const [baseData, setBaseData] = useState<Record<string, PdaValue>>({});
  const [labels, setLabels] = useState<FieldLabel[]>([]);
  const [overrides, setOverrides] = useState<Record<string, PdaValue>>({});
  // Le correzioni valgono per questo cliente: si perdono cambiando lui o il modulo
  const { markSaved } = useFormSnapshot('pda', overrides, { scope: `/pratiche/moduli?modulo=&clientId=${clientId ?? ''}`, enabled: Object.keys(overrides).length > 0 });
  const [flatten, setFlatten] = useState(false);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const confirmMissing = useConfirmMissing();
  /** Errori di caricamento dei dati; gli esiti di anteprima, scarico e salvataggio sono notifiche. */
  const [err, setErr] = useState('');
  const [blockError, setBlockError] = useState<{ message: string; link: string } | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const confirmLeave = useConfirmLeave();
  const [preview, setPreview] = useState<{ url: string; name: string; /** Con che cosa è stata compilata: la pagina accanto può cambiare cliente o modulo */ made: Record<string, unknown>; overrides: Record<string, PdaValue> } | null>(null);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url); }, [preview]);

  useEffect(() => {
    api<{ templates: PdaTemplateMeta[] }>('/api/pda/templates').then((r) => setTemplates(r.templates)).catch((e) => setErr(e.message));
  }, []);

  // Ricerca cliente
  useEffect(() => {
    const q = clientQuery.trim();
    if (q.length < 2) { setClientHits([]); return; }
    let stale = false;
    const h = setTimeout(() => {
      api<{ clients: ClientRow[] }>(`/api/clients?q=${encodeURIComponent(q)}`)
        .then((r) => { if (!stale) setClientHits(r.clients.slice(0, 12)); })
        .catch(() => { if (!stale) setClientHits([]); });
    }, 250);
    return () => { stale = true; clearTimeout(h); };
  }, [clientQuery]);

  // Contesto cliente (utenze, contratti). Con un cliente nuovo spariscono subito dati e correzioni di quello di prima
  useEffect(() => {
    let stale = false;
    setCtx(null);
    setBaseData({});
    setOverrides({});
    markSaved({});
    setChosenSp({ LUCE: '', GAS: '' });
    setWarnings([]);
    if (!clientId) return;
    setErr('');
    api<PdaContextResponse>(`/api/pda/context/${clientId}`)
      .then((r) => { if (!stale) setCtx(r); })
      .catch((e) => { if (!stale) setErr(e.message); });
    return () => { stale = true; };
  }, [clientId, markSaved]);

  const segment: 'privati' | 'business' | null = ctx ? (ctx.client.clientType === 'PRIVATE' ? 'privati' : 'business') : null;

  // La PDA del cliente, in base al segmento e alla pratica o all'ultimo contratto. Se è superata non se ne propone una di un altro fornitore
  const proposed = useMemo((): { pick?: PdaTemplateMeta; superseded?: PdaTemplateMeta } => {
    if (!ctx) return {};
    const inSegment = templates.filter((t) => t.segment === segment);
    const known = ctx.contracts.filter((c) => c.supplierSlug && inSegment.some((t) => t.supplierSlug === c.supplierSlug));
    const from = known.find((c) => c.id === fromContract);
    const ofSupplier = inSegment.filter((t) => t.supplierSlug === (from || known[0])?.supplierSlug);
    // Aperta da una pratica: il modulo della sua fornitura, se il fornitore ne ha uno per la luce e uno per il gas
    const fitting = from ? ofSupplier.filter((t) => (from.commodity === 'DUAL' ? t.commodities.length === 2 : t.commodities.some((k) => k === from.commodity))) : [];
    const choices = fitting.length ? fitting : ofSupplier;
    const isCondo = ctx.client.clientType === 'CONDOMINIUM';
    const condoPick = isCondo ? choices.find((t) => isUsable(t) && t.id.includes('condominio')) || inSegment.find((t) => isUsable(t) && t.id.includes('condominio')) : undefined;
    const pick = condoPick || choices.find(isUsable);
    return pick || !choices.length ? { pick: pick || inSegment.find(isUsable) } : { superseded: choices[0] };
  }, [ctx, templates, segment, fromContract]);
  useEffect(() => {
    if (proposed.pick && templates.find((t) => t.id === templateId)?.segment !== segment) setTemplateId(proposed.pick.id);
  }, [proposed]); // eslint-disable-line react-hooks/exhaustive-deps

  const usable = useMemo(() => templates.filter(isUsable), [templates]);
  const unavailable = templates.filter((t) => !isUsable(t));
  const template = usable.find((t) => t.id === templateId);
  const supplierSlug = template?.supplierSlug || '';
  const active = ctx?.affiliations[supplierSlug] || [];
  const source = ctx?.contracts.find((c) => c.id === fromContract && c.supplierSlug === supplierSlug);
  const ofContract = source?.affiliation ? source : undefined;
  const sourceSp = ctx?.supplyPoints.find((s) => s.id === source?.supplyPointId && template?.commodities.includes(s.commodity) && [s.commodity, 'DUAL'].includes(source!.commodity));
  const spOf = (commodity: 'LUCE' | 'GAS') => chosenSp[commodity] || (sourceSp?.commodity === commodity ? String(sourceSp.id) : 'auto');
  const [luceSpId, gasSpId] = [spOf('LUCE'), spOf('GAS')];
  // Il mandato della pratica può essere finito: la sua affiliazione resta tra le scelte
  const affiliations = ofContract && !active.some((a) => a.key === ofContract.affiliation!.key) ? [ofContract.affiliation!, ...active] : active;
  // Una scelta fatta per un altro fornitore o cliente non vale
  const chosenAffiliation = affiliation.scope === `${clientId} ${supplierSlug}` ? affiliation.key : '';
  const usedAffiliation = chosenAffiliation || ofContract?.affiliation?.key || '';

  // Dati base dal gestionale
  useEffect(() => {
    if (!clientId || !templateId || ctx?.client.id !== clientId) { setBaseData({}); return; }
    let stale = false;
    api<{ data: Record<string, PdaValue>; labels: FieldLabel[] }>('/api/pda/data', {
      method: 'POST',
      body: JSON.stringify({ clientId, templateId, luceSpId, gasSpId, contractId: source?.id, affiliation: chosenAffiliation })
    })
      .then((r) => { if (!stale) { setBaseData(r.data); setLabels(r.labels); setErr(''); } })
      .catch((e) => { if (!stale) setErr(e.message); });
    return () => { stale = true; };
  }, [clientId, templateId, luceSpId, gasSpId, source?.id, chosenAffiliation, ctx]);
  /** Dati arrivati per il cliente e il modulo scelti: prima non si compila. */
  const ready = 'isBusiness' in baseData;

  const merged = useMemo(() => {
    const m: Record<string, PdaValue> = { ...baseData, ...overrides };
    // Come sul server: l'addebito scelto nella scheda vale appena c'è l'IBAN, anche se scritto qui
    if (!('pagamentoSdd' in overrides)) m.pagamentoSdd = !m.pagamentoBollettino && Boolean(String(m.iban ?? '').trim());
    return m;
  }, [baseData, overrides]);
  const grouped = useMemo(() => {
    const isBusiness = Boolean(baseData.isBusiness);
    const isCondo = Boolean(baseData.isCondominio);
    const out: Array<{ group: string; title: string; fields: FieldLabel[] }> = [];
    for (const g of GROUP_ORDER) {
      if (g === 'Azienda' && !isBusiness) continue;
      if (g === 'Condominio' && !isCondo) continue;
      if (g === 'Luce' && template && !template.commodities.includes('LUCE')) continue;
      if (g === 'Gas' && template && !template.commodities.includes('GAS')) continue;
      const fields = labels
        .filter((l) => l.group === g)
        .filter((l) => !(isCondo && g === 'Azienda' && BUSINESS_ONLY_PDA_KEYS.has(l.key)))
        .map((l) => (isCondo && l.key === 'ragioneSociale' ? { ...l, label: tr('Denominazione condominio') } : isCondo && l.key === 'cfAzienda' ? { ...l, label: tr('Codice fiscale condominio') } : l));
      if (fields.length) out.push({ group: g, title: isCondo && g === 'Azienda' ? tr('Dati condominio e amministratore') : tr(g), fields });
    }
    return out;
  }, [labels, baseData.isBusiness, baseData.isCondominio, template]);

  const essentialMissing = useMemo(
    () => (template ? missingPda(merged, template.commodities, overrides.pagamentoSdd === false).map((k) => labels.find((l) => l.key === k)?.label || k) : []),
    [template, merged, labels, overrides]
  );

  /** Modulo con un solo indirizzo di fornitura e luce e gas in posti diversi: quale stampare lo sceglie l'agente. */
  const twoAddresses = useMemo(() => {
    if (!template?.singleSupplyAddress) return null;
    const text = (s: string) => [[merged[`${s}Via`], merged[`${s}Civico`]].filter(Boolean).join(' '), merged[`${s}Comune`]].filter(Boolean).join(', ');
    const [luce, gas] = [text('luce'), text('gas')];
    const plain = (v: string) => v.toUpperCase().replace(/[^A-Z0-9À-Ú]+/g, '');
    return luce && gas && plain(luce) !== plain(gas) ? { luce, gas } : null;
  }, [template, merged]);

  const setField = (k: string, v: PdaValue) => setOverrides((o) => ({
    ...o,
    [k]: v,
    // Addebito e bollettino si escludono
    ...(k === 'pagamentoSdd' && v ? { pagamentoBollettino: false } : {}),
    ...(k === 'pagamentoBollettino' && v ? { pagamentoSdd: false } : {})
  }));

  const selectClient = (c: ClientRow) => {
    setClientQuery('');
    setClientHits([]);
    setSearchParams({ clientId: String(c.id) });
  };

  const fill = async (action: 'preview' | 'download' | 'save') => {
    if (!clientId || !template) return;
    if (!(await confirmMissing(essentialMissing, { confirmLabel: tr('Genera comunque'), note: tr('Sul modulo questi spazi restano vuoti.'), once: `${clientId} ${templateId}` }))) return;
    setBusy(true); setWarnings([]); setBlockError(null);
    try {
      const made = { clientId, templateId, luceSpId, gasSpId, contractId: source?.id, affiliation: chosenAffiliation, overrides, flatten };
      const body = JSON.stringify({ ...made, save: action === 'save', preview: action === 'preview' });
      if (action === 'save') {
        const r = await api<{ fileName: string; warnings: string[]; missingFields: string[]; filled: number }>('/api/pda/fill', { method: 'POST', body });
        markSaved(overrides);
        setWarnings([...r.warnings, ...r.missingFields.map((f) => tr('Campo non trovato: {{f}}', { f }))]);
        toast.success(tr('Salvata nel fascicolo del cliente: {{fileName}} ({{filled}} campi compilati).', { fileName: r.fileName, filled: r.filled }));
        return;
      }
      const res = await request('/api/pda/fill', { method: 'POST', credentials: 'include', headers: baseHeaders(), body });
      if (!res.ok) {
        let m = tr('Errore {{status}}', { status: res.status });
        let data: Record<string, unknown> = {};
        try {
          data = (await res.json()) || {};
          if (data?.error) m = String(data.error);
        } catch { /* ignore */ }
        throw new ApiError(res.status, m, data);
      }
      setWarnings(readWarnings(res));
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const disp = res.headers.get('content-disposition') || '';
      const fileName = fileNameFrom(disp) ?? `PDA_${templateId}.pdf`;
      if (action === 'preview') {
        // Con l'anteprima affiancata, quella nuova prende il posto di quella aperta
        if (preview && !(await confirmLeave(pdfEditsKey(preview.url)))) { URL.revokeObjectURL(url); return; }
        setPreview({ url, name: fileName, made, overrides });
      } else {
        saveAs(url, fileName);
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      }
      if (action === 'download') {
        markSaved(overrides);
        toast.success(tr('PDA scaricata.'));
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 403 && e.data.code === 'AGENT_PROFILE_INCOMPLETE') {
        setBlockError({
          message: e.message,
          link: typeof e.data.link === 'string' ? e.data.link : '/impostazioni/profilo#account'
        });
      }
      toast.error(tr('PDA non compilata: {{message}}', { message: (e as Error).message }));
    } finally {
      setBusy(false);
    }
  };

  const bySupplier = useMemo(() => {
    const m = new Map<string, PdaTemplateMeta[]>();
    usable.forEach((t) => { m.set(t.supplierLabel, [...(m.get(t.supplierLabel) || []), t]); });
    return [...m.entries()];
  }, [usable]);

  const spOptions = (commodity: 'LUCE' | 'GAS') => (ctx?.supplyPoints || []).filter((s) => s.commodity === commodity);
  const queryClientId = searchParams.get('clientId');

  return (
    // Colonne secondo lo spazio vero, non lo schermo: l'anteprima affiancata stringe la pagina
    <div className="space-y-5 @container">
      <Breadcrumbs
        onlyExplicit
        currentLabel={tr('PDA precompilate')}
        fallbackBack={queryClientId && ctx && String(ctx.client.id) === queryClientId ? { path: `/clienti/${ctx.client.id}/pratiche`, label: ctx.client.displayName } : null}
      />
      <AgentWarningsBanner />
      {blockError && (
        <Notice tone="error" role="alert">
          <span>{blockError.message}</span>{' '}
          <Link to={blockError.link} className="font-semibold underline tap-link">{tr('Completa il profilo')}</Link>
        </Notice>
      )}
      {err && <Notice tone="error">{err}</Notice>}

      <div className="grid grid-cols-1 @min-[45rem]:grid-cols-3 gap-4">
        {/* Cliente */}
        <div className={cardClass}>
          <CardHeader title={tr('1. Cliente')} />
          <div className="p-4 space-y-3 text-xs">
            {ctx ? (
              <div className="flex items-center justify-between gap-2 rounded-md border border-sky-200 bg-sky-50 px-3 py-2">
                <div>
                  <div className="font-semibold text-slate-900">{ctx.client.displayName}</div>
                  <div className="text-xs text-muted">{tr('{{v}} · {{supplies}}', { v: ctx.client.clientType === 'PRIVATE' ? tr('Privato') : ctx.client.clientType === 'CONDOMINIUM' ? tr('Condominio') : tr('Azienda'), supplies: countSupplies(ctx.supplyPoints.length) })}</div>
                </div>
                <Link to={`/clienti/${ctx.client.id}`} className="text-sky-700 font-semibold tap-link hover:underline">{tr('Scheda')}</Link>
              </div>
            ) : (
              <div className="text-muted">{tr('Nessun cliente selezionato.')}</div>
            )}
            <div className="relative">
              <SearchInput
                label={tr('Cerca clienti')}
                value={clientQuery}
                onChange={(e) => setClientQuery(e.target.value)}
                placeholder={tr('Cerca per nome, CF, P.IVA, POD/PDR...')}
              />
              {clientHits.length > 0 && (
                <div className="absolute z-20 mt-1 w-full max-h-72 overflow-auto rounded-md border border-line bg-white shadow-lg">
                  {clientHits.map((c) => (
                    <button key={c.id} type="button" onClick={() => selectClient(c)} className="block w-full text-left px-3 py-2 hover:bg-sky-50 cursor-pointer">
                      <div className="font-semibold text-slate-800">{c.displayName}</div>
                      <div className="text-xs text-muted truncate">{c.codiceFiscale || c.partitaIva || ''} {c.podPdrList ? `· ${c.podPdrList}` : ''}</div>
                    </button>
                  ))}
                </div>
              )}
            </div>
            {ctx && (
              <div className="space-y-2 pt-1">
                <Field label={tr('Fornitura luce')}>
                  <Select value={luceSpId} onChange={(e) => setChosenSp((p) => ({ ...p, LUCE: e.target.value }))}>
                    <option value="auto">{tr('Automatica (prima fornitura luce con POD)')}</option>
                    <option value="none">{tr('Nessuna')}</option>
                    {spOptions('LUCE').map((s) => <option key={s.id} value={s.id}>{s.code || tr('POD mancante')} {s.comune ? `· ${s.comune}` : ''}</option>)}
                  </Select>
                </Field>
                <Field label={tr('Fornitura gas')}>
                  <Select value={gasSpId} onChange={(e) => setChosenSp((p) => ({ ...p, GAS: e.target.value }))}>
                    <option value="auto">{tr('Automatica (prima fornitura gas con PDR)')}</option>
                    <option value="none">{tr('Nessuna')}</option>
                    {spOptions('GAS').map((s) => <option key={s.id} value={s.id}>{s.code || tr('PDR mancante')} {s.comune ? `· ${s.comune}` : ''}</option>)}
                  </Select>
                </Field>
              </div>
            )}
          </div>
        </div>

        {/* PDA */}
        <div className={`${cardClass} @min-[45rem]:col-span-2`}>
          <CardHeader title={tr('2. PDA del fornitore')} count={usable.length} />
          <div className="p-4 space-y-3 text-xs">
            {usable.length === 0 && <p className="text-muted">{tr('Nessuna PDA disponibile.')}</p>}
            {proposed.superseded && template?.supplierSlug !== proposed.superseded.supplierSlug && (
              <Notice tone="warning" role="status" title={tr('La PDA di {{name}} non è disponibile', { name: proposed.superseded.supplierLabel })}>{proposed.superseded.version!.message}</Notice>
            )}
            <div className="grid grid-cols-1 @min-[30rem]:grid-cols-2 gap-2">
              {bySupplier.map(([supplier, list]) => (
                <div key={supplier} className="rounded-md border border-line p-2">
                  <div className="font-semibold text-slate-700 mb-1 flex items-center gap-2"><SupplierLogo name={supplier} slug={list[0]?.supplierSlug} />{supplier}</div>
                  <div className="space-y-1">
                    {list.map((t) => {
                      const mismatch = segment && t.segment !== segment;
                      return (
                        <label key={t.id} className={`flex items-start gap-2 rounded px-1.5 py-1 cursor-pointer ${templateId === t.id ? 'bg-sky-50' : 'hover:bg-slate-50'} ${!t.available ? 'opacity-50' : ''}`}>
                          <input type="radio" name="pda" checked={templateId === t.id} disabled={!t.available} onChange={() => setTemplateId(t.id)} className="mt-0.5" />
                          <span>
                            <span className="font-medium text-slate-800">{shortLabel(t)}</span>
                            <span className="ml-1.5 text-xs text-muted">{t.segment === 'privati' ? tr('Privati') : tr('Business')} · {t.commodities.join('+')}</span>
                            {mismatch && <span className="ml-1.5 text-xs font-semibold text-amber-700">{tr('segmento diverso')}</span>}
                            {!t.available && <span className="ml-1.5 text-xs font-semibold text-rose-700">{tr('PDF assente')}</span>}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
            {unavailable.length > 0 && (
              <details className="rounded-md border border-line px-3 py-2">
                <summary className="font-semibold text-slate-700 cursor-pointer">{unavailable.length === 1 ? tr('1 PDA non disponibile: il documento del fornitore è cambiato') : tr('{{n}} PDA non disponibili: i documenti dei fornitori sono cambiati', { n: unavailable.length })}</summary>
                <ul className="mt-2 space-y-2">
                  {unavailable.map((t) => (
                    <li key={t.id} className="wrap-anywhere">
                      <span className="font-medium text-slate-800">{t.supplierLabel} · {shortLabel(t)}</span>
                      <span className="block text-muted">{t.version!.message}</span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {template && (
              <div className="rounded-md border border-line bg-head px-3 py-2 space-y-1">
                <div className="text-xs text-slate-600">
                  {tr('Modello: {{sourceFileName}}', { sourceFileName: template.sourceFileName })}
                </div>
                {affiliations.length > 1 && (
                  <Field label={tr('Agenzia o fornitori diretti')} className="max-w-xl py-1"
                    hint={<>{usedAffiliation && usedAffiliation === ofContract?.affiliation?.key && <span className="block break-words text-slate-700">{tr('Della pratica: {{name}}', { name: affiliationName(ofContract.affiliation) })}</span>}{tr('Nome dell\'agenzia e codice agente stampati sulla PDA.')}</>}>
                    <Select value={usedAffiliation} onChange={(e) => setAffiliation({ scope: `${clientId} ${supplierSlug}`, key: e.target.value })}>
                      {!ofContract && <option value="">{tr('— scegli —')}</option>}
                      {affiliations.map((a) => <option key={a.key} value={a.key}>{a.key === ofContract?.affiliation?.key ? tr('{{name}} (della pratica)', { name: affiliationName(a) }) : affiliationName(a)}</option>)}
                    </Select>
                  </Field>
                )}
                {template.notes.map((n) => <div key={n} className="text-xs text-muted">• {n}</div>)}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Dati */}
      {ctx && template && (
        <div className={cardClass}>
          <CardHeader
            title={tr('3. Dati da riportare')}
            actions={
              <>
                {Object.keys(overrides).length > 0 && (
                  <Button variant="link" onClick={() => setOverrides({})} className="text-xs text-slate-600">
                    <RotateCcw className="w-3.5 h-3.5" /> {tr('Ripristina dati del gestionale')}
                  </Button>
                )}
                <span className="text-xs text-muted">{tr('La scheda cliente non cambia.')}</span>
              </>
            }
          />
          <div className="p-4 space-y-4 text-xs">
            {ready && essentialMissing.length > 0 && (
              <div className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span><b>{tr('Dati importanti mancanti:')}</b> {tr('{{v}}. Puoi completarli qui sotto o nella scheda cliente.', { v: essentialMissing.join(', ') })}</span>
              </div>
            )}
            {ready && twoAddresses && (
              <fieldset className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900 space-y-1">
                <legend className="sr-only">{tr('Indirizzo di fornitura da stampare')}</legend>
                <div className="font-semibold">{tr('Luce e gas sono a indirizzi diversi, ma il modulo ne ha uno solo: scegli quale stampare.')}</div>
                {(['luce', 'gas'] as const).map((s) => (
                  <label key={s} className="flex items-center gap-2 cursor-pointer">
                    <input type="radio" name="fornDa" checked={(merged.fornDa === 'gas' ? 'gas' : 'luce') === s} onChange={() => setField('fornDa', s)} />
                    <span><b>{s === 'luce' ? tr('Luce') : tr('Gas')}</b>: {twoAddresses[s]}</span>
                  </label>
                ))}
              </fieldset>
            )}
            <div className="grid grid-cols-1 @min-[30rem]:grid-cols-2 @min-[62rem]:grid-cols-3 gap-4">
              {grouped.map(({ group, title, fields }) => (
                <div key={group} className="rounded-md border border-line p-3 space-y-2">
                  <div className="font-semibold text-slate-700">{title}</div>
                  {fields.map((f) => {
                    const v = merged[f.key];
                    const changed = f.key in overrides;
                    if (f.kind === 'bool' || typeof baseData[f.key] === 'boolean') {
                      return (
                        <Checkbox key={f.key} checked={Boolean(v)} onChange={(e) => setField(f.key, e.target.checked)}>
                          <span className={changed ? 'font-semibold text-brand' : 'text-slate-700'}>{f.label}</span>
                        </Checkbox>
                      );
                    }
                    return (
                      <Field key={f.key} label={<span className={`${changed ? 'font-semibold text-brand' : 'text-muted'}`}>{f.label}{changed ? tr(' · modificato') : ''}</span>}>
                        <Input
                          placeholder={PDA_EXAMPLE[f.key]}
                          value={String(v ?? '')}
                          onChange={(e) => setField(f.key, e.target.value)}
                          className={!String(v ?? '').trim() ? 'border-amber-300 bg-amber-50/40' : ''}
                        />
                      </Field>
                    );
                  })}
                </div>
              ))}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
              <Checkbox checked={flatten} onChange={(e) => setFlatten(e.target.checked)} disabled={template.mode !== 'acroform'} className="text-slate-600">
                {tr('Blocca i campi (PDF non più modificabile){{v}}', { v: template.mode !== 'acroform' ? tr(' – non necessario per questa PDA') : '' })}
              </Checkbox>
              <div className="flex flex-wrap gap-2">
                <Button disabled={busy || !ready} onClick={() => fill('preview')}>
                  <Eye className="w-4 h-4" /> {tr('Anteprima')}
                </Button>
                <Button disabled={busy || !ready} onClick={() => fill('download')}>
                  <Download className="w-4 h-4" /> {tr('Scarica PDF')}
                </Button>
                <Button disabled={busy || !ready} onClick={() => fill('save')} variant="primary">
                  <Save className="w-4 h-4" /> {tr('Salva nel fascicolo cliente')}
                </Button>
              </div>
            </div>
            {warnings.length > 0 && (
              <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900 space-y-0.5">
                {warnings.map((w) => <div key={w}>• {w}</div>)}
              </div>
            )}
          </div>
        </div>
      )}
      {preview && (
        <FilePreview
          name={preview.name}
          viewUrl={preview.url}
          downloadUrl={preview.url}
          pdf
          editable
          allowDownloadEdits
          onSaveEdits={async (edits, mode) => {
            const body = JSON.stringify({ ...preview.made, save: mode !== 'download', edits });
            if (mode === 'download') {
              const r = await request('/api/pda/fill', { method: 'POST', credentials: 'include', headers: baseHeaders(), body });
              if (!r.ok) {
                const errData = await r.json().catch(() => ({})) as { error?: string };
                throw new Error(errData.error || tr('Errore {{status}}', { status: r.status }));
              }
              const blob = await r.blob();
              const url = URL.createObjectURL(blob);
              saveAs(url, preview.name);
              setTimeout(() => URL.revokeObjectURL(url), 60_000);
              toast.success(tr('PDF modificato scaricato.'));
              return;
            }
            const res = await api<{ fileName: string; filled: number }>('/api/pda/fill', { method: 'POST', body });
            if (preview.made.clientId === clientId) markSaved(preview.overrides);
            toast.success(tr('PDA modificata salvata nel fascicolo cliente: {{fileName}}.', { fileName: res.fileName }));
          }}
          onClose={() => setPreview(null)}
        />
      )}
    </div>
  );
}
