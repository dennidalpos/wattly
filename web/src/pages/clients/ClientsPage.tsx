import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ChevronDown, Copy, Download, FileSpreadsheet, FileText, FileUp, Plus, RotateCcw, Trash2, Upload, UserPlus, Users } from 'lucide-react';
import { hasTag, parseTags, tagKey } from '@shared/client-tags';
import { missingIdentity } from '@shared/missing-data';
import { validateCF, validateEmail, validatePhone, validatePIVA } from '@shared/validators';
import { api, ApiError, can } from '../../api/client';
import { fieldToneClass, ValidationBadge } from '../../components/records/ValidationBadge';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { ListActions } from '../../components/records/ListActions';
import { missingLabels, useConfirmMissing } from '../../components/records/useConfirmMissing';
import { useRememberedFilter } from '../../context/PreferencesContext';
import { BulkTags, TagChips } from '../../components/records/ClientTags';
import { ClientTypeLabel } from '../../components/records/StatusBadge';
import { CommodityBadge } from '../../components/records/CommodityBadge';
import { MapButton } from '../../components/address/AddressMap';
import { consentOf, ContactBar, EmailLink, PhoneLinks } from '../../components/records/ContactLinks';
import { callNumber } from '@shared/contact';
import { ColumnPicker } from '../../components/ui/ColumnPicker';
import { useAuth } from '../../context/AuthContext';
import { useAgentView } from '../../context/AgentViewContext';
import { useDownload } from '../../components/files/useDownload';
import { Button, buttonClass, DataTable, TableExport, DateText, EmptyState, Field, fieldErrorClass, FilterBar, Input, LoadError, Menu, MenuItem, Select, SidePanel, TabBar, tabClass, useAllowLeave, useDataTable, useFormSnapshot, usePanelClose, useToast, type DataColumn, type FilterDef, cardClass } from '../../components/ui';
import { EXAMPLE } from '../../lib/examples';
import { countClients, countContracts, countSupplies } from '../../lib/format';
import { useLatest } from '../../lib/useLatest';
import { copyText } from '../../lib/clipboard';
import { runEach } from '../../lib/bulk';
import { HubHeader } from '../../components/layout/TabHub';
import { tr } from '../../i18n';
import { localDay } from '@shared/local-day';

interface ClientListRow {
  id: number;
  clientType: 'PRIVATE' | 'BUSINESS' | 'CONDOMINIUM';
  displayName: string;
  codiceFiscale: string | null;
  partitaIva: string | null;
  cfAzienda: string | null;
  studioAmmNome: string | null;
  numUnitaImmobiliari: number | null;
  cellulare: string | null;
  email: string | null;
  /** Recapiti da usare: del cliente o, se mancano, del rappresentante. */
  contactPhone: string | null;
  contactLandline: string | null;
  contactClientType: string;
  contactConsent: number;
  contactEmail: string | null;
  docScadenza: string | null;
  agentName: string | null;
  tags: string | null;
  supplyPointsCount: number;
  contractsCount: number;
  nextExpiryDate: string | null;
  podPdrList: string | null;
  supplies: Array<{ commodity: string; code: string | null; address: string }>;
  supplyAddresses: string[];
}

type ClientCol = 'displayName' | 'clientType' | 'cfPiva' | 'supplyAddress' | 'podPdrList' | 'contacts' | 'nextExpiryDate' | 'docScadenza' | 'agentName' | 'tags';

/** Utenze con indirizzo di fornitura: distingue più forniture dello stesso cliente. */
function SupplyAddressCell({ c }: { c: ClientListRow }) {
  if (!c.supplies?.length) return <span className="text-muted">—</span>;
  const shown = c.supplies.slice(0, 3);
  return (
    <div className="space-y-0.5 md:max-w-42 min-[87.5rem]:max-w-56 2xl:max-w-72">
      {shown.map((s, i) => (
        <div key={i} className="flex items-start gap-1.5" title={s.code || ''}>
          <CommodityBadge commodity={s.commodity} />
          <span className={`${c.supplies.length === 1 ? 'line-clamp-2' : 'truncate'} ${s.address ? 'text-slate-700' : 'text-muted italic'}`}>{s.address || tr('indirizzo non indicato')}</span>
          <MapButton address={s.address} />
        </div>
      ))}
      {c.supplies.length > shown.length && <div className="text-xs text-muted">{tr('+{{n}} altre forniture', { n: c.supplies.length - shown.length })}</div>}
    </div>
  );
}

const EMPTY_CLIENT = { clientType: 'PRIVATE', cognome: '', nome: '', ragioneSociale: '', codiceFiscale: '', partitaIva: '', cfAzienda: '', cellulare: '', email: '' };

export function ClientsPage() {
  const nav = useNavigate();
  const confirm = useConfirm();
  const confirmMissing = useConfirmMissing();
  const toast = useToast();
  const download = useDownload();
  const pdfInputRef = useRef<HTMLInputElement>(null);
  const { user } = useAuth();
  const [clients, setClients] = useState<ClientListRow[]>([]);
  const [counts, setCounts] = useState<{ all: number; PRIVATE: number; CONDOMINIUM: number; BUSINESS: number }>({ all: 0, PRIVATE: 0, CONDOMINIUM: 0, BUSINESS: 0 });
  const [q, setQ] = useState('');
  const [type, setType] = useRememberedFilter('clients.type');
  const { narrowed } = useAgentView();
  const [savedAgent, setAgentFilter] = useRememberedFilter('clients.agent');
  const agentFilter = narrowed ? '' : savedAgent;
  const [expiryFilter, setExpiryFilter] = useRememberedFilter('clients.expiry');
  const [tagFilter, setTagFilter] = useRememberedFilter('clients.tag');
  const [warnDays, setWarnDays] = useState(120);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const start = useLatest();
  const [searchParams, setSearchParams] = useSearchParams();
  const [showNew, setShowNew] = useState(searchParams.get('nuovo') === '1');
  /** Fase 22: errore del server mostrato sotto il campo che l'ha causato. */
  const [fieldErr, setFieldErr] = useState<{ field: string; text: string } | null>(null);

  useEffect(() => {
    if (searchParams.get('nuovo') === '1') {
      setShowNew(true);
      const next = new URLSearchParams(searchParams);
      next.delete('nuovo');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const [newForm, setNewForm] = useState(EMPTY_CLIENT);
  // D14: nuovo cliente rapido aperto con dati scritti e non salvati.
  const { dirty: newDirty } = useFormSnapshot('new-client-quick', newForm, { enabled: showNew });
  const allowLeave = useAllowLeave();
  /** Annulla: chiude e svuota il modulo, così riaprendolo non restano i dati di prima (5S.3). */
  const closeNew = usePanelClose(newDirty, () => { setShowNew(false); setNewForm(EMPTY_CLIENT); setFieldErr(null); });

  const load = async () => {
    const isLast = start();
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (q.trim()) qs.set('q', q.trim());
      if (type) qs.set('type', type);
      const data = await api<{ clients: ClientListRow[]; counts?: { all: number; PRIVATE: number; CONDOMINIUM: number; BUSINESS: number }; expiryWarningDays: number }>(`/api/clients?${qs.toString()}`);
      if (!isLast()) return;
      setClients(data.clients);
      if (data.counts) setCounts(data.counts);
      setWarnDays(data.expiryWarningDays);
      setLoadError('');
    } catch (e) {
      if (isLast()) setLoadError((e as Error).message);
    } finally {
      if (isLast()) setLoading(false);
    }
  };

  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [q, type]); // eslint-disable-line react-hooks/exhaustive-deps -- load legge solo questi filtri

  const agentsList = useMemo(() => {
    const s = new Set<string>();
    for (const c of clients) if (c.agentName) s.add(c.agentName);
    return Array.from(s).sort((a, b) => a.localeCompare(b, 'it'));
  }, [clients]);

  /** Etichette presenti nell'elenco, una per scrittura a meno di maiuscole. */
  const tagsList = useMemo(() => {
    const found = new Map<string, string>();
    for (const c of clients) for (const t of parseTags(c.tags)) if (!found.has(tagKey(t))) found.set(tagKey(t), t);
    return Array.from(found.values()).sort((a, b) => a.localeCompare(b, 'it'));
  }, [clients]);
  // La scelta ricordata vale anche se intanto è cambiato il maiuscolo dei dati
  const tagChoice = tagsList.find((t) => tagKey(t) === tagKey(tagFilter)) ?? tagFilter;

  const filteredClients = useMemo(() => {
    const until = localDay(warnDays);
    const in30 = localDay(30);
    return clients.filter((c) => {
      if (agentFilter && (c.agentName || '') !== agentFilter) return false;
      if (expiryFilter === 'ce_soon' && (!c.nextExpiryDate || c.nextExpiryDate > until)) return false;
      if (expiryFilter === 'doc_soon' && (!c.docScadenza || c.docScadenza > in30)) return false;
      if (expiryFilter === 'no_sp' && c.supplyPointsCount > 0) return false;
      if (tagFilter && !hasTag(c.tags, tagFilter)) return false;
      return true;
    });
  }, [clients, agentFilter, expiryFilter, tagFilter, warnDays]);

  // Tabella unica (lotto v13): chiave 'clients' mantenuta per colonne e ordinamento già salvati
  const columns = useMemo<DataColumn<ClientListRow, ClientCol>[]>(() => [
    {
      key: 'displayName', label: tr('Cliente'), required: true, primary: true, className: 'md:min-w-40', sortValue: (c) => c.displayName,
      render: (c) => (
        <>
          <Link to={`/clienti/${c.id}`} className="inline-block max-md:py-1 md:tap-link font-semibold text-brand-strong hover:underline">{c.displayName}</Link>
          <div className="text-xs text-muted">
            {countSupplies(c.supplyPointsCount)}, {countContracts(c.contractsCount)}
            {c.clientType === 'CONDOMINIUM' && c.studioAmmNome ? ` · ${c.studioAmmNome}` : ''}
          </div>
        </>
      )
    },
    { key: 'nextExpiryDate', card: 'aside', label: tr('Pross. scadenza'), className: 'whitespace-nowrap', sortValue: (c) => c.nextExpiryDate || '', render: (c) => <DateText value={c.nextExpiryDate} relative warnDays={warnDays} /> },
    { key: 'clientType', card: 'inline', label: tr('Profilo'), sortValue: (c) => c.clientType, render: (c) => <ClientTypeLabel type={c.clientType} /> },
    {
      key: 'cfPiva', card: 'inline', label: tr('CF / P.IVA'), className: 'font-mono', sortValue: (c) => c.codiceFiscale || c.partitaIva || c.cfAzienda || '',
      render: (c) => (
        <>
          {c.codiceFiscale && <div>{c.codiceFiscale}</div>}
          {c.cfAzienda && c.cfAzienda !== c.partitaIva && c.cfAzienda !== c.codiceFiscale && <div>{tr('CF {{cf}}', { cf: c.cfAzienda })}</div>}
          {c.partitaIva && <div>{tr('P.IVA {{partitaIva}}', { partitaIva: c.partitaIva })}</div>}
        </>
      )
    },
    { key: 'supplyAddress', card: 'line', label: tr('Indirizzo fornitura'), sortValue: (c) => c.supplyAddresses?.[0] || '', render: (c) => <SupplyAddressCell c={c} /> },
    {
      key: 'podPdrList', label: tr('POD / PDR'), defaultVisible: false, className: 'font-mono max-w-[200px] truncate', sortValue: (c) => c.podPdrList || '',
      render: (c) => <span title={c.podPdrList || ''}>{c.podPdrList || <span className="text-muted">—</span>}</span>
    },
    {
      key: 'contacts', card: 'line', label: tr('Contatti'), sortValue: (c) => c.contactPhone || c.contactLandline || c.contactEmail || '',
      render: (c) => {
        const shown = callNumber(c.contactPhone, c.contactLandline) || c.contactPhone || c.contactLandline;
        return (
          <>
            <div className="-my-1 flex flex-wrap items-center gap-x-1.5 md:max-w-32 min-[87.5rem]:max-w-none">
              <span>{shown ? <PhoneLinks value={shown} area="md:pt-1.5 md:-mt-1.5" client={{ clientId: c.id, name: c.displayName, consent: consentOf(c) }} /> : '—'}</span>
              <ContactBar clientId={c.id} name={c.displayName} consent={consentOf(c)} phone={c.contactPhone} landline={c.contactLandline} email={c.contactEmail} />
            </div>
            {c.contactEmail && <div className="max-md:hidden md:max-w-32 min-[87.5rem]:max-w-48"><EmailLink value={c.contactEmail} area="md:pb-1.5 md:-mb-1.5" /></div>}
          </>
        );
      }
    },
    { key: 'docScadenza', label: tr('Scad. documento'), defaultVisible: false, className: 'whitespace-nowrap', sortValue: (c) => c.docScadenza || '', render: (c) => <DateText value={c.docScadenza} relative warnDays={30} /> },
    { key: 'tags', card: 'line', label: tr('Etichette'), defaultVisible: false, className: 'md:max-w-48', sortValue: (c) => c.tags || '', render: (c) => (c.tags ? <TagChips value={c.tags} /> : <span className="text-muted">—</span>) },
    { key: 'agentName', card: 'inline', label: tr('Agente'), defaultVisible: can(user, 'clients.all') && !narrowed, className: 'text-slate-600', sortValue: (c) => c.agentName || '', render: (c) => c.agentName || '—' }
  ], [user, narrowed, warnDays]);
  const table = useDataTable({ rows: filteredClients, columns, rowKey: (c) => c.id, persistKey: 'clients', defaultSort: { key: 'displayName' } });

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFieldErr(null);
    // Cambiando tipologia restano scritti campi che non si vedono più: non vanno inviati
    const { cognome, nome, codiceFiscale, ragioneSociale, partitaIva, cfAzienda, cellulare, email, ...common } = newForm;
    if (!(await confirmMissing(missingLabels(missingIdentity(newForm)), { note: tr('Senza nome la scheda si chiama «Cliente da completare».') }))) return;
    const body = {
      ...common,
      ...(newForm.clientType === 'PRIVATE'
        ? { cognome, nome, codiceFiscale, cellulare, email }
        : newForm.clientType === 'CONDOMINIUM'
          ? { ragioneSociale, cfAzienda, partitaIva, rappCellulare: cellulare, emailAmm: email }
          : { ragioneSociale, partitaIva, cfAzienda, rappCellulare: cellulare, emailAmm: email })
    };
    try {
      const res = await api<{ client: { id: number } }>('/api/clients', {
        method: 'POST',
        body: JSON.stringify(body)
      });
      setShowNew(false);
      allowLeave();
      void nav(`/clienti/${res.client.id}`);
    } catch (ex) {
      const dupId = ex instanceof ApiError ? Number(ex.data.duplicateClientId) || 0 : 0;
      if (dupId && (await confirm({ title: tr('Cliente già presente'), message: (ex as Error).message, confirmLabel: tr('Apri la scheda esistente') }))) {
        setShowNew(false);
        allowLeave();
        void nav(`/clienti/${dupId}`);
        return;
      }
      if (dupId) return;
      const field = ex instanceof ApiError && typeof ex.data.field === 'string' ? ex.data.field : '';
      const fieldMap: Record<string, string> = { codiceFiscale: 'codiceFiscale', cfAzienda: 'cfAzienda', partitaIva: 'partitaIva', email: 'email', cellulare: 'cellulare' };
      if (fieldMap[field]) setFieldErr({ field: fieldMap[field], text: (ex as Error).message });
      else if (ex instanceof ApiError && ex.data.code === 'CLIENTE_ALTRO_AGENTE') {
        setFieldErr({ field: newForm.clientType === 'PRIVATE' ? 'codiceFiscale' : 'partitaIva', text: ex.message });
      } else toast.error((ex as Error).message);
    }
  };

  const setNew = (k: keyof typeof newForm, v: string) => {
    setNewForm((f) => ({ ...f, [k]: v }));
    if (fieldErr?.field === k) setFieldErr(null);
  };

  const filtersActive = Boolean(q.trim() || type || agentFilter || expiryFilter || tagFilter);
  const filters: FilterDef[] = [
    {
      key: 'type', label: tr('Profilo'), value: type, onChange: setType, allLabel: tr('Tutti i profili'), primary: true,
      options: [{ value: 'PRIVATE', label: tr('Solo privati') }, { value: 'BUSINESS', label: tr('Solo aziende e P.IVA') }, { value: 'CONDOMINIUM', label: tr('Solo condomini') }]
    },
    {
      key: 'expiry', label: tr('Situazione'), value: expiryFilter, onChange: setExpiryFilter, allLabel: tr('Tutte le situazioni'), primary: true,
      options: [
        { value: 'ce_soon', label: tr('Con scadenze CE (≤ {{warnDays}}gg / scadute)', { warnDays }) },
        { value: 'doc_soon', label: tr('Doc. identità in scadenza (≤ 30gg)') },
        { value: 'no_sp', label: tr('Senza forniture POD/PDR') }
      ]
    },
    ...(tagsList.length || tagFilter
      ? [{ key: 'tag', label: tr('Etichetta'), value: tagChoice, onChange: setTagFilter, allLabel: tr('Tutte le etichette'), primary: true, options: tagsList.map((t) => ({ value: t, label: t })) }]
      : []),
    ...(can(user, 'clients.all') && !narrowed
      ? [{ key: 'agent', label: tr('Agente'), value: agentFilter, onChange: setAgentFilter, allLabel: tr('Tutti gli agenti'), primary: true, options: agentsList.map((a) => ({ value: a, label: a })) }]
      : [])
  ];
  const resetFilters = () => { setQ(''); setType(''); setAgentFilter(''); setExpiryFilter(''); setTagFilter(''); };

  /** Azioni sui clienti scelti con le caselle: copiare i recapiti, eliminare. */
  const copyContacts = async (rows: ClientListRow[]) => {
    const lines = rows.map((c) => [c.displayName, c.contactPhone || c.contactLandline || '', c.contactEmail || ''].filter(Boolean).join(' · '));
    if (await copyText(lines.join('\n'))) toast.success(rows.length === 1 ? tr('Recapiti copiati.') : tr('Recapiti di {{n}} clienti copiati.', { n: rows.length }));
    else toast.error(tr('Copia non riuscita: il browser non l\'ha permessa.'));
  };
  const removeClients = async (rows: ClientListRow[], clear: () => void) => {
    const message = [
      tr('Con ogni cliente vengono eliminate forniture, pratiche, note e allegati.'),
      tr('Non si può annullare. I file degli allegati restano sul server, nella cartella degli allegati eliminati.'),
      rows.slice(0, 8).map((c) => `• ${c.displayName}`).join('\n') + (rows.length > 8 ? `\n${tr('e altri {{n}}', { n: rows.length - 8 })}` : '')
    ].join('\n');
    if (!(await confirm({ title: rows.length === 1 ? tr('Eliminare {{name}}?', { name: rows[0].displayName }) : tr('Eliminare {{n}} clienti?', { n: rows.length }), message, confirmLabel: tr('Elimina'), danger: true }))) return;
    const r = await runEach(rows, (c) => api(`/api/clients/${c.id}`, { method: 'DELETE' }), (c) => c.displayName);
    if (r.ok) toast.success(r.ok === 1 ? tr('Cliente eliminato.') : tr('{{n}} clienti eliminati.', { n: r.ok }));
    if (r.failed.length) toast.error(tr('Non eliminati: {{list}}', { list: r.failed.map((f) => `${f.name} (${f.message})`).join('; ') }));
    clear();
    await load();
  };

  const handlePdfFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Azzera il campo così lo stesso file può essere scelto di nuovo.
    e.target.value = '';
    if (file) void nav('/pratiche/moduli?modulo=scheda', { state: { importPdfFile: file } });
  };

  return (
    <div className="space-y-4">
      <HubHeader
        subtitle={countClients(table.rows.length)}
        actions={
          <>
            <ListActions to="/clienti/importa" label={tr('Importa')} icon={Upload} compact />
            <Menu
              label={tr('Scheda PDF')}
              variant="secondary"
              size="md"
              trigger={<><FileText className="w-3.5 h-3.5" aria-hidden="true" /> {tr('Scheda PDF')} <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" /></>}
            >
              <MenuItem
                icon={<Download className="w-4 h-4" aria-hidden="true" />}
                onClick={() => void download('/api/pdf-forms/templates/privati/blank', 'modulo-privati-vuoto-v3.pdf')}
              >
                {tr('Scarica vuota — Privati')}
              </MenuItem>
              <MenuItem
                icon={<Download className="w-4 h-4" aria-hidden="true" />}
                onClick={() => void download('/api/pdf-forms/templates/condomini/blank', 'modulo-condomini-vuoto-v3.pdf')}
              >
                {tr('Scarica vuota — Condomini')}
              </MenuItem>
              <MenuItem
                icon={<Download className="w-4 h-4" aria-hidden="true" />}
                onClick={() => void download('/api/pdf-forms/templates/business/blank', 'modulo-business-vuoto-v3.pdf')}
              >
                {tr('Scarica vuota — Aziende / P.IVA')}
              </MenuItem>
              <div className="my-1 border-t border-line" />
              <MenuItem
                icon={<FileUp className="w-4 h-4" aria-hidden="true" />}
                onClick={() => pdfInputRef.current?.click()}
              >
                {tr('Importa scheda compilata')}
              </MenuItem>
            </Menu>
            {/* Fuori dal popover del Menu: chiudendolo, un input interno sparirebbe prima di ricevere il file. */}
            <input ref={pdfInputRef} type="file" accept=".pdf,application/pdf" className="hidden" onChange={handlePdfFile} />
            <Link to="/clienti/nuovo-da-documento" className={buttonClass('secondary')}><FileUp className="w-3.5 h-3.5" /> {tr('Da bolletta')}</Link>
            <Button onClick={() => { setNewForm({ ...EMPTY_CLIENT, clientType: type === 'CONDOMINIUM' || type === 'BUSINESS' ? type : 'PRIVATE' }); setShowNew(true); }} variant="primary"><UserPlus className="w-3.5 h-3.5" /> {tr('Nuovo cliente')}</Button>
          </>
        }
      />

      <SidePanel
        open={showNew}
        title={tr('Nuovo cliente')}
        subtitle={tr('Il resto dei dati si completa nella scheda.')}
        onClose={closeNew}
        footer={
          <>
            <Button onClick={closeNew}>{tr('Annulla')}</Button>
            <Button type="submit" form="new-client" variant="primary"><Plus className="w-4 h-4" /> {tr('Crea e apri la scheda')}</Button>
          </>
        }
      >
        <form id="new-client" onSubmit={handleCreate} className="campi-scritti grid grid-cols-2 gap-3 text-xs">
            <Field className="col-span-2" label={tr('Tipologia')}>
              <Select
                value={newForm.clientType}
                onChange={(e) => setNewForm({ ...newForm, clientType: e.target.value })}
              >
                <option value="PRIVATE">{tr('Privato (domestico o altri usi)')}</option>
                <option value="BUSINESS">{tr('Azienda / Partita IVA')}</option>
                <option value="CONDOMINIUM">{tr('Condominio')}</option>
              </Select>
            </Field>
            {newForm.clientType === 'PRIVATE' ? (
              <>
                <Field label={<>{tr('Cognome')}<ValidationBadge value={newForm.cognome} isValid={Boolean(newForm.cognome.trim())} required /></>}>
                  <Input placeholder={EXAMPLE.cognome} value={newForm.cognome} onChange={(e) => setNewForm({ ...newForm, cognome: e.target.value.toUpperCase() })} className={fieldToneClass(newForm.cognome, Boolean(newForm.cognome.trim()))} />
                </Field>
                <Field label={<>{tr('Nome')}<ValidationBadge value={newForm.nome} isValid={Boolean(newForm.nome.trim())} required /></>}>
                  <Input placeholder={EXAMPLE.nome} value={newForm.nome} onChange={(e) => setNewForm({ ...newForm, nome: e.target.value.toUpperCase() })} className={fieldToneClass(newForm.nome, Boolean(newForm.nome.trim()))} />
                </Field>
                <Field className="col-span-2" label={<>{tr('Codice fiscale')}<ValidationBadge value={newForm.codiceFiscale} isValid={validateCF(newForm.codiceFiscale).ok} /></>} error={fieldErr?.field === 'codiceFiscale' && fieldErr.text}>
                  <Input placeholder={EXAMPLE.codiceFiscale} value={newForm.codiceFiscale} onChange={(e) => setNew('codiceFiscale', e.target.value.toUpperCase())} className={`font-mono ${fieldErr?.field === 'codiceFiscale' ? fieldErrorClass : fieldToneClass(newForm.codiceFiscale, validateCF(newForm.codiceFiscale).ok)}`} />
                </Field>
              </>
            ) : newForm.clientType === 'CONDOMINIUM' ? (
              <>
                <Field className="col-span-2" label={<>{tr('Denominazione condominio')}<ValidationBadge value={newForm.ragioneSociale} isValid={Boolean(newForm.ragioneSociale.trim())} required /></>}>
                  <Input placeholder={EXAMPLE.ragioneSociale} value={newForm.ragioneSociale} onChange={(e) => setNewForm({ ...newForm, ragioneSociale: e.target.value.toUpperCase() })} className={fieldToneClass(newForm.ragioneSociale, Boolean(newForm.ragioneSociale.trim()))} />
                </Field>
                <Field className="col-span-2" label={<>{tr('Codice fiscale condominio')}<ValidationBadge value={newForm.cfAzienda} isValid={(newForm.cfAzienda || '').trim().length === 11 ? validatePIVA(newForm.cfAzienda).ok : validateCF(newForm.cfAzienda).ok} /></>} error={fieldErr?.field === 'cfAzienda' && fieldErr.text}>
                  <Input placeholder={EXAMPLE.cfAzienda} value={newForm.cfAzienda || ''} onChange={(e) => setNew('cfAzienda', e.target.value.toUpperCase())} className={`font-mono ${fieldErr?.field === 'cfAzienda' ? fieldErrorClass : fieldToneClass(newForm.cfAzienda, (newForm.cfAzienda || '').trim().length === 11 ? validatePIVA(newForm.cfAzienda).ok : validateCF(newForm.cfAzienda).ok)}`} />
                </Field>
              </>
            ) : (
              <>
                <Field className="col-span-2" label={<>{tr('Ragione sociale o denominazione')}<ValidationBadge value={newForm.ragioneSociale} isValid={Boolean(newForm.ragioneSociale.trim())} required /></>}>
                  <Input placeholder={EXAMPLE.ragioneSociale} value={newForm.ragioneSociale} onChange={(e) => setNewForm({ ...newForm, ragioneSociale: e.target.value.toUpperCase() })} className={fieldToneClass(newForm.ragioneSociale, Boolean(newForm.ragioneSociale.trim()))} />
                </Field>
                <Field className="col-span-2" label={<>{tr('Partita IVA')}<ValidationBadge value={newForm.partitaIva} isValid={validatePIVA(newForm.partitaIva).ok} /></>} error={fieldErr?.field === 'partitaIva' && fieldErr.text}>
                  <Input placeholder={EXAMPLE.partitaIva} value={newForm.partitaIva} onChange={(e) => setNew('partitaIva', e.target.value)} className={`font-mono ${fieldErr?.field === 'partitaIva' ? fieldErrorClass : fieldToneClass(newForm.partitaIva, validatePIVA(newForm.partitaIva).ok)}`} />
                </Field>
              </>
            )}
            <Field label={<>{tr('Cellulare')}<ValidationBadge value={newForm.cellulare} isValid={validatePhone(newForm.cellulare)} /></>} error={fieldErr?.field === 'cellulare' && fieldErr.text}>
              <Input placeholder={EXAMPLE.cellulare} value={newForm.cellulare} onChange={(e) => setNew('cellulare', e.target.value)} className={fieldErr?.field === 'cellulare' ? fieldErrorClass : fieldToneClass(newForm.cellulare, validatePhone(newForm.cellulare))} />
            </Field>
            <Field label={<>{tr('Email')}<ValidationBadge value={newForm.email} isValid={validateEmail(newForm.email)} /></>} error={fieldErr?.field === 'email' && fieldErr.text}>
              <Input type="email" placeholder={EXAMPLE.email} value={newForm.email} onChange={(e) => setNew('email', e.target.value)} className={fieldErr?.field === 'email' ? fieldErrorClass : fieldToneClass(newForm.email, validateEmail(newForm.email))} />
            </Field>
        </form>
      </SidePanel>

      <TabBar role="tablist" aria-label={tr('Anagrafiche per profilo')}>
        {([
          ['', tr('Tutti'), counts.all],
          ['PRIVATE', tr('Privati'), counts.PRIVATE],
          ['CONDOMINIUM', tr('Condomini'), counts.CONDOMINIUM],
          ['BUSINESS', tr('Aziende / P.IVA'), counts.BUSINESS]
        ] as const).map(([val, label, n]) => (
          <button
            key={val || 'all'}
            type="button"
            role="tab"
            aria-selected={type === val}
            onClick={() => setType(val)}
            className={tabClass(type === val)}
          >
            {label}
            <span className={`px-1.5 py-0.5 rounded-full text-[11px] font-semibold tabular-nums ${type === val ? 'bg-white text-brand-strong border border-brand/30' : 'bg-slate-100 text-slate-700'}`}>{n}</span>
          </button>
        ))}
      </TabBar>

      <FilterBar
        search={{ value: q, onChange: setQ, placeholder: tr('Cerca per nome, CF, P.IVA, studio amm., POD/PDR, indirizzo fornitura, cellulare...'), label: tr('Cerca clienti') }}
        filters={filters}
        resultCount={table.rows.length}
        onReset={resetFilters}
      >
        <ColumnPicker cols={table.cols} /><TableExport table={table} name={tr('Clienti')} />
      </FilterBar>

      {loadError ? <LoadError message={loadError} onRetry={load} /> : <div className={`${cardClass} overflow-hidden`}>
        <DataTable
          table={table}
          loading={loading}
          caption={tr('Clienti')}
          bulkActions={(rows, clear) => (
            <>
              <Button size="sm" onClick={() => void copyContacts(rows)}><Copy className="w-3.5 h-3.5" aria-hidden="true" /> {tr('Copia recapiti')}</Button>
              <BulkTags ids={rows.map((c) => c.id)} onDone={load} clear={clear} />
              <Button size="sm" variant="dangerOutline" onClick={() => void removeClients(rows, clear)}><Trash2 className="w-3.5 h-3.5" aria-hidden="true" /> {tr('Elimina')}</Button>
            </>
          )}
          empty={filtersActive ? (
            <EmptyState
              title={tr('Nessun cliente con questa ricerca o questi filtri')}
              action={<Button onClick={resetFilters}><RotateCcw className="w-3.5 h-3.5" /> {tr('Togli i filtri')}</Button>}
            />
          ) : (
            <EmptyState
              icon={<Users className="w-8 h-8" />}
              title={tr('Ancora nessun cliente')}
              description={tr('Crea la prima scheda a mano, leggila da una bolletta oppure importa l\'elenco che usavi finora (Excel o CSV).')}
              action={
                <div className="flex flex-wrap justify-center gap-2">
                  <Button onClick={() => setShowNew(true)} variant="primary"><UserPlus className="w-4 h-4" /> {tr('Nuovo cliente')}</Button>
                  <Link to="/clienti/nuovo-da-documento" className={buttonClass('secondary')}><FileUp className="w-4 h-4" /> {tr('Da bolletta')}</Link>
                  <Link to="/clienti/importa" className={buttonClass('secondary')}><FileSpreadsheet className="w-4 h-4" /> {tr('Importa da Excel/CSV')}</Link>
                </div>
              }
            />
          )}
        />
      </div>}
    </div>
  );
}
