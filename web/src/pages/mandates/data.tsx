import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, can } from '../../api/client';
import type { RulesOrigin } from '../../components/suppliers/ModuleRules';
import type { RuleSourcesInfo } from '../../components/suppliers/RuleSources';
import { useAuth } from '../../context/AuthContext';
import { usePortal } from '../../context/PortalContext';
import type { SupplierAffiliation } from '../../lib/affiliations';
import type { SupplierForm } from './supplier-forms';
import { useLatest } from '../../lib/useLatest';
import { tr } from '../../i18n';

/**
 * Dati della sezione Fornitori e agenzie, comuni alle sue pagine, alla pagina di un'agenzia e alla barra dei passi.
 * Ogni agente lavora con uno o più mandati: diretti con un fornitore, oppure tramite un'agenzia che offre
 * più fornitori e può avere un portale.
 */
interface Sup { id: number; name: string; slug: string; mandateToConfigure?: boolean }
export interface SupplierMandate { status: 'ATTIVO' | 'NON_INIZIATO' | 'SOSPESO' | 'SCADUTO' | 'CESSATO'; agencyName: string | null; userName: string | null; startDate: string | null; endDate: string | null }
export interface Supplier extends Sup, SupplierForm {
  /** L'utente li gestisce e nessuna pratica o mandato lo usa */
  canDelete: boolean;
  /** Mandato registrato in Fornitori e agenzie → Mandati; null se non c'è */
  mandate: SupplierMandate | null;
  /** Fornitore precaricato per cui non è ancora stato registrato un mandato */
  mandateToConfigure: boolean;
  /** Avvisi di divergenza aperti rispetto alle fonti autorevoli (ARERA). */
  openDivergencesCount: number;
  sources: RuleSourcesInfo;
  /** Il fornitore ha regole sue; senza, vedi quelle delle affiliazioni */
  hasRules: boolean;
  territorialSources: Array<{ file: string; date: string }>;
  /** Modulo da cui vengono le regole; null se scritte a mano o per chi non le gestisce */
  rulesOrigin: RulesOrigin | null;
  /** Agenzie e fornitori diretti che l'utente può leggere, con le loro regole; `rules` sono quelle del fornitore */
  affiliations: SupplierAffiliation[];
  stats: { total: number; koCount: number; okCount: number };
  cte?: { expiring: number; total: number };
}
export interface MandateCode { id?: number; supplierId: number | null; supplierName?: string | null; code: string; notes?: string | null }
export interface MandateLevel { supplierId: number | null; supplierName: string | null; level: string; validFrom: string | null }
/** `suppliers` sono quelli da mostrare; `anySupplier` = l'agenzia non ha un elenco e li ammette tutti */
export interface Mandate {
  id: number; userId: number; userName: string | null; kind: 'DIRETTO' | 'AGENZIA';
  supplierId: number | null; supplierName: string | null; agencyId: number | null; agencyName: string | null;
  portalId: number | null; portalName: string | null;
  /** Il portale manda dati al gestionale; falso senza portale */
  portalSync: boolean;
  agentCode: string | null; codes: MandateCode[]; levels: MandateLevel[]; startDate: string | null; endDate: string | null;
  status: 'ATTIVO' | 'SOSPESO' | 'CESSATO'; notes: string | null; label: string; suppliers: Sup[]; anySupplier: boolean; contracts: number; plans: number; portalLinked: boolean;
}
export interface Agency {
  id: number; name: string; partitaIva: string | null; referente: string | null; email: string | null; telefono: string | null; website: string | null;
  portalId: number | null; portalName: string | null; notes: string | null; active: boolean; createdByName: string | null;
  activeMandates: number; myMandates: number; suppliers: Sup[]; anySupplier: boolean; canEdit: boolean;
}
export interface PortalOpt { id: number; name: string; active: number; baseUrl: string }
export interface UserOpt { id: number; fullName: string; role: string }

interface MandateData {
  loading: boolean;
  error: string;
  mandates: Mandate[];
  agencies: Agency[];
  portals: PortalOpt[];
  suppliers: Supplier[];
  openDivergencesTotal: number;
  catalogLoaded: boolean;
  /** Fornitori tra cui scegliere: solo attivi, più quelli appena aggiunti da un pannello, anche se l'elenco non si è riletto */
  supplierChoices: Sup[];
  /** Nuovo fornitore scritto in un pannello, o quello che c'è già con lo stesso nome */
  addSupplier: (name: string) => Promise<Sup>;
  users: UserOpt[];
  reload: () => Promise<void>;
}

const Ctx = createContext<MandateData | null>(null);

export function MandateDataProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const canAll = can(user, 'mandates.manage');
  const { lastFinishedAt } = usePortal();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [mandates, setMandates] = useState<Mandate[]>([]);
  const [agencies, setAgencies] = useState<Agency[]>([]);
  const [portals, setPortals] = useState<PortalOpt[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [openDivergencesTotal, setOpenDivergencesTotal] = useState(0);
  const [catalogLoaded, setCatalogLoaded] = useState(false);
  const [added, setAdded] = useState<Sup[]>([]);
  const [users, setUsers] = useState<UserOpt[]>([]);

  const startLoad = useLatest();
  const reload = useCallback(async () => {
    const isLast = startLoad();
    try {
      const [m, a, s] = await Promise.all([
        api<{ mandates: Mandate[] }>('/api/mandates'),
        api<{ agencies: Agency[]; portals: PortalOpt[] }>('/api/mandates/agencies'),
        api<{ suppliers: Supplier[]; openDivergencesTotal?: number; catalogLoaded?: boolean }>('/api/suppliers')
      ]);
      if (!isLast()) return;
      setMandates(m.mandates);
      setAgencies(a.agencies);
      setPortals(a.portals);
      setSuppliers(s.suppliers);
      setOpenDivergencesTotal(s.openDivergencesTotal ?? 0);
      setCatalogLoaded(Boolean(s.catalogLoaded));
      setError('');
    } catch (e) { if (isLast()) setError((e as Error).message); } finally { if (isLast()) setLoading(false); }
  }, [startLoad]);
  // Anche dopo ogni aggiornamento dal portale
  useEffect(() => { void reload(); }, [reload, lastFinishedAt]);
  const addSupplier = useCallback(async (name: string) => {
    const { supplier } = await api<{ supplier: Sup }>('/api/suppliers', { method: 'POST', body: JSON.stringify({ name }) });
    setAdded((p) => [...p, supplier]);
    void reload();
    return supplier;
  }, [reload]);
  const supplierChoices = useMemo<Sup[]>(() => {
    const active = suppliers.filter((s) => s.isActive !== false);
    return [...active, ...added.filter((a, i) => ![...active, ...added.slice(0, i)].some((s) => s.id === a.id))];
  }, [suppliers, added]);
  useEffect(() => {
    if (canAll) api<{ users: UserOpt[] }>('/api/users/assignable').then((r) => setUsers(r.users)).catch(() => setUsers([]));
  }, [canAll]);

  return <Ctx.Provider value={{ loading, error, mandates, agencies, portals, suppliers, openDivergencesTotal, catalogLoaded, supplierChoices, addSupplier, users, reload }}>{children}</Ctx.Provider>;
}

export function useMandateData(): MandateData {
  const c = useContext(Ctx);
  if (!c) throw new Error('useMandateData fuori da MandateDataProvider');
  return c;
}

const STATUS_LABEL: Record<string, string> = { ATTIVO: tr('Attivo'), SOSPESO: tr('Sospeso'), CESSATO: tr('Cessato') };
const STATUS_TONE: Record<string, string> = {
  ATTIVO: 'bg-emerald-100 text-emerald-800',
  SOSPESO: 'bg-amber-100 text-amber-800',
  CESSATO: 'bg-slate-200 text-slate-600'
};
export function MandateStatus({ status }: { status: Mandate['status'] }) {
  return <span className={`px-2 py-0.5 rounded text-xs font-medium ${STATUS_TONE[status]}`}>{STATUS_LABEL[status]}</span>;
}
