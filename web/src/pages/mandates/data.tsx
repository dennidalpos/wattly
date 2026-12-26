import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, can } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import type { SupplierForm } from '../suppliers/forms';

/**
 * Dati della sezione Mandati e portali, comuni alle sue pagine e alla barra dei passi.
 * Ogni agente lavora con uno o più mandati: diretti con un fornitore, oppure tramite un'agenzia che offre
 * più fornitori e può avere un portale.
 */
export interface Sup { id: number; name: string; slug: string; mandateToConfigure?: boolean }
/** Fornitore in catalogo; `canDelete`: l'utente li gestisce e nessuna pratica o mandato lo usa */
export interface Supplier extends Sup, SupplierForm { canDelete: boolean }
export interface MandateCode { id?: number; supplierId: number | null; supplierName?: string | null; code: string; notes?: string | null }
export interface MandateLevel { supplierId: number | null; supplierName: string | null; level: string; validFrom: string | null }
export interface Mandate {
  id: number; userId: number; userName: string | null; kind: 'DIRETTO' | 'AGENZIA';
  supplierId: number | null; supplierName: string | null; agencyId: number | null; agencyName: string | null;
  portalId: number | null; portalName: string | null;
  /** Il portale manda dati al gestionale; falso senza portale o con un portale di solo collegamento */
  portalSync: boolean;
  agentCode: string | null; codes: MandateCode[]; levels: MandateLevel[]; startDate: string | null; endDate: string | null;
  status: 'ATTIVO' | 'SOSPESO' | 'CESSATO'; notes: string | null; label: string; suppliers: Sup[]; contracts: number; plans: number; portalLinked: boolean;
}
export interface Agency {
  id: number; name: string; partitaIva: string | null; referente: string | null; email: string | null; telefono: string | null;
  portalId: number | null; portalName: string | null; notes: string | null; active: boolean; createdByName: string | null;
  activeMandates: number; myMandates: number; suppliers: Sup[]; canEdit: boolean;
}
export interface PortalOpt { id: number; name: string; active: number; baseUrl: string; linkOnly: number }
export interface UserOpt { id: number; fullName: string; role: string }

interface MandateData {
  loading: boolean;
  error: string;
  mandates: Mandate[];
  agencies: Agency[];
  portals: PortalOpt[];
  suppliers: Supplier[];
  users: UserOpt[];
  reload: () => Promise<void>;
}

const Ctx = createContext<MandateData | null>(null);

export function MandateDataProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const canAll = can(user, 'mandates.manage');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [mandates, setMandates] = useState<Mandate[]>([]);
  const [agencies, setAgencies] = useState<Agency[]>([]);
  const [portals, setPortals] = useState<PortalOpt[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [users, setUsers] = useState<UserOpt[]>([]);

  const reload = useCallback(async () => {
    try {
      const [m, a, s] = await Promise.all([
        api<{ mandates: Mandate[] }>('/api/mandates'),
        api<{ agencies: Agency[]; portals: PortalOpt[] }>('/api/mandates/agencies'),
        api<{ suppliers: Supplier[] }>('/api/suppliers')
      ]);
      setMandates(m.mandates);
      setAgencies(a.agencies);
      setPortals(a.portals);
      setSuppliers(s.suppliers);
      setError('');
    } catch (e) { setError((e as Error).message); } finally { setLoading(false); }
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => {
    if (canAll) api<{ users: UserOpt[] }>('/api/users/assignable').then((r) => setUsers(r.users)).catch(() => setUsers([]));
  }, [canAll]);

  return <Ctx.Provider value={{ loading, error, mandates, agencies, portals, suppliers, users, reload }}>{children}</Ctx.Provider>;
}

export function useMandateData(): MandateData {
  const c = useContext(Ctx);
  if (!c) throw new Error('useMandateData fuori da MandateDataProvider');
  return c;
}
