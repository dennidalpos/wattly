import React, { useEffect, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { api, can } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { Checkbox, Button, CardHeader, cardClass, Input, LoadError, PageSkeleton, Select, useToast } from '../../components/ui';
import { countClients, countContracts, countMandates } from '../../lib/format';
import { useFreshData } from '../../lib/useFreshData';
import { usePortal } from '../../context/PortalContext';
import { tr } from '../../i18n';

interface TransferUser { id: number; fullName: string; active: boolean; clients: number; mandates: number; portalAccounts: number }

/** Impostazioni → Utenti → Passaggio clienti: passare clienti e pratiche da un agente all'altro. */
export function TransfersPage() {
  const confirm = useConfirm();
  const toast = useToast();
  const { user: me } = useAuth();
  const { hasPortals } = usePortal();
  /** Chi non vede tutti i clienti può cedere solo i propri (regola del server) */
  const all = can(me, 'clients.all');
  const [searchParams] = useSearchParams();
  const [users, setUsers] = useState<TransferUser[] | null>(null);
  const [clients, setClients] = useState<Array<{ id: number; displayName: string; agentName: string | null }>>([]);
  const [error, setError] = useState('');
  const [transfer, setTransfer] = useState({ from: '', to: '', includeMandates: false });
  const [assign, setAssign] = useState({ filter: '', clientId: '', agentId: '' });
  const flash = (m: string, isErr = false) => { if (isErr) toast.error(m); else toast.success(m); };
  const load = async () => {
    try {
      const [u, c] = await Promise.all([
        api<{ users: TransferUser[] }>('/api/users'),
        api<{ clients: Array<{ id: number; displayName: string; agentName: string | null }> }>('/api/clients', { headers: { 'X-Wattly-Agent': 'all' } }) // da qui si spostano i clienti di chiunque
      ]);
      setUsers(u.users); setClients(c.clients); setError('');
    } catch (e) { setError((e as Error).message); }
  };
  useFreshData(() => void load());
  // Dall'avviso di un utente disattivato: anche con il riquadro già aperto
  const { key: visit } = useLocation();
  const asked = all && searchParams.get('da');
  useEffect(() => { if (asked) setTransfer((t) => ({ ...t, from: asked })); }, [asked, visit]);
  const failed = error && <LoadError message={error} onRetry={() => void load()} />;
  if (!users) return failed || <PageSkeleton />;

  const doTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transfer.from || !transfer.to) return;
    const from = users.find((u) => u.id === Number(transfer.from));
    const to = users.find((u) => u.id === Number(transfer.to));
    const what = !transfer.includeMandates ? tr('tutti i clienti e le pratiche') : hasPortals ? tr('tutti i clienti, le pratiche, i mandati e i collegamenti al portale') : tr('tutti i clienti, le pratiche e i mandati');
    if (!(await confirm({
      title: tr('Spostare {{what}} di {{fullName}} a {{fullName2}}?', { what, fullName: from?.fullName, fullName2: to?.fullName }),
      message: transfer.includeMandates && hasPortals && tr('Nome utente e password del portale non passano: {{fullName}} dovrà accedere con i suoi in Portali → Accessi ai portali.', { fullName: to?.fullName })
    }))) return;
    try {
      const r = await api<{ clients: number; contracts: number; mandates: number; portalAccounts: number }>(`/api/users/${transfer.to}/transfer-portfolio`, {
        method: 'POST', body: JSON.stringify({ fromUserId: Number(transfer.from), includeMandates: transfer.includeMandates })
      });
      flash(tr('Trasferiti: {{clients}}, {{contracts}}{{v}}.', { clients: countClients(r.clients), contracts: countContracts(r.contracts), v: !transfer.includeMandates ? '' : hasPortals ? tr(', {{mandates}} e {{links}}', { mandates: countMandates(r.mandates), links: r.portalAccounts === 1 ? tr('1 collegamento al portale') : tr('{{n}} collegamenti al portale', { n: r.portalAccounts }) }) : tr(', {{mandates}}', { mandates: countMandates(r.mandates) }) }));
      setTransfer({ from: '', to: '', includeMandates: false });
    } catch (e2) { flash((e2 as Error).message, true); }
  };

  const doAssign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assign.clientId || !assign.agentId) return;
    try {
      const r = await api<{ contracts: number }>(`/api/clients/${assign.clientId}/assign`, { method: 'PATCH', body: JSON.stringify({ assignedAgentId: Number(assign.agentId) }) });
      flash(tr('Cliente riassegnato, con {{contracts}}.', { contracts: countContracts(r.contracts) }));
      setAssign({ ...assign, clientId: '' });
    } catch (e2) { flash((e2 as Error).message, true); }
  };

  const assignable = clients.filter((c) => !assign.filter.trim() || `${c.displayName} ${c.agentName || ''}`.toLowerCase().includes(assign.filter.toLowerCase()));

  return (
    <div className="grid lg:grid-cols-2 gap-4">
      {failed && <div className="lg:col-span-2">{failed}</div>}
      <form onSubmit={doTransfer} className={cardClass}>
        <CardHeader level={3} title={tr('Trasferisci tutto il portafoglio')} info={tr('Quando un agente lascia il team o i suoi clienti li ha caricati un altro utente.')} />
        <div className="p-4 space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-2">
            <Select required value={transfer.from} onChange={(e) => setTransfer({ ...transfer, from: e.target.value })} aria-label={tr('Da')}>
              <option value="">{tr('Da…')}</option>
              {users.filter((u) => (all || u.id === me?.id) && (u.clients > 0 || u.mandates > 0 || u.portalAccounts > 0)).map((u) => <option key={u.id} value={u.id}>{u.fullName} ({u.clients})</option>)}
            </Select>
            <Select required value={transfer.to} onChange={(e) => setTransfer({ ...transfer, to: e.target.value })} aria-label={tr('A')}>
              <option value="">{tr('A…')}</option>
              {users.filter((u) => u.active).map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}
            </Select>
          </div>
          <Checkbox checked={transfer.includeMandates} onChange={(e) => setTransfer({ ...transfer, includeMandates: e.target.checked })} className="items-start">
            <span>
              {hasPortals ? tr('Includi mandati, codici, piani e collegamenti portale') : tr('Includi mandati, codici, piani e accessi salvati')}
              <span className="block text-muted">{tr('Passano anche gli estratti conto trimestrali dei mandati, non i compensi registrati. Solo per spostare un account, non quando un agente lascia il team.')}</span>
            </span>
          </Checkbox>
          <Button type="submit">{tr('Trasferisci')}</Button>
        </div>
      </form>

      <form onSubmit={doAssign} className={cardClass}>
        <CardHeader level={3} title={tr('Riassegna un singolo cliente')} />
        <div className="p-4 space-y-3 text-xs">
          <Input value={assign.filter} onChange={(e) => setAssign({ ...assign, filter: e.target.value })} placeholder={tr('Cerca cliente…')} aria-label={tr('Cerca clienti')} />
          <div className="grid grid-cols-2 gap-2">
            <Select required value={assign.clientId} onChange={(e) => setAssign({ ...assign, clientId: e.target.value })} aria-label={tr('Cliente')}>
              <option value="">{tr('Cliente…')}</option>
              {assignable.slice(0, 300).map((c) => <option key={c.id} value={c.id}>{c.displayName} ({c.agentName || 'n/d'})</option>)}
            </Select>
            <Select required value={assign.agentId} onChange={(e) => setAssign({ ...assign, agentId: e.target.value })} aria-label={tr('Agente')}>
              <option value="">{tr('Agente…')}</option>
              {users.filter((u) => u.active).map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}
            </Select>
          </div>
          <Button type="submit">{tr('Riassegna cliente e pratiche')}</Button>
        </div>
      </form>
    </div>
  );
}
