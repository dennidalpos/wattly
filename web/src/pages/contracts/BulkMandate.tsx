import { useEffect, useState } from 'react';
import { Link2, Unlink } from 'lucide-react';
import { api, can } from '../../api/client';
import { useAgentView } from '../../context/AgentViewContext';
import { useAuth } from '../../context/AuthContext';
import { Button, Select, useToast } from '../../components/ui';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { tr } from '../../i18n';
import { countContracts } from '../../lib/format';

interface MandateOption { id: number; userId: number; userName: string | null; label: string; status: string }

/** Collega o scollega dal mandato le pratiche scelte con le caselle (stessa azione di Pratiche → Elenco). */
export function BulkMandate({ ids, onDone, clear }: { ids: number[]; onDone: () => void | Promise<void>; clear: () => void }) {
  const confirm = useConfirm();
  const toast = useToast();
  const { user } = useAuth();
  const { narrowed } = useAgentView();
  const [mandates, setMandates] = useState<MandateOption[]>([]);
  const [mandate, setMandate] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<{ mandates: MandateOption[] }>('/api/mandates/choices').then((r) => setMandates(r.mandates)).catch(() => setMandates([]));
  }, []);
  const text = (m: MandateOption) => `${can(user, 'clients.all') && !narrowed && m.userName ? `${m.userName} · ` : ''}${m.label}${m.status !== 'ATTIVO' ? ` (${m.status.toLowerCase()})` : ''}`;

  const run = async (unlink: boolean) => {
    const m = mandates.find((x) => String(x.id) === mandate);
    if (!unlink && !m) { toast.error(tr('Scegli il mandato a cui collegare le pratiche.')); return; }
    const question = unlink
      ? (ids.length === 1 ? tr('Scollegare 1 pratica dal suo mandato? Il nome del canale resta scritto sulla pratica.') : tr('Scollegare {{n}} pratiche dal loro mandato? Il nome del canale resta scritto sulla pratica.', { n: ids.length }))
      : tr('Collegare {{contracts}} al mandato "{{m}}"? Le pratiche di altri agenti vengono saltate.', { contracts: countContracts(ids.length), m: text(m!) });
    if (!(await confirm(question))) return;
    setBusy(true);
    try {
      const r = await api<{ updated: number; skippedOtherAgent: number; skippedNotFound: number }>('/api/contracts/bulk-mandate', {
        method: 'POST',
        body: JSON.stringify({ contractIds: ids, mandateId: unlink ? null : m!.id })
      });
      const skipped = [
        r.skippedOtherAgent ? tr('{{skippedOtherAgent}} saltate perché di un altro agente', { skippedOtherAgent: r.skippedOtherAgent }) : '',
        r.skippedNotFound ? tr('{{skippedNotFound}} non trovate', { skippedNotFound: r.skippedNotFound }) : ''
      ].filter(Boolean).join(', ');
      toast.success(tr('{{contracts}} {{v}}.{{v2}}', { contracts: countContracts(r.updated), v: unlink ? (r.updated === 1 ? tr('scollegata') : tr('scollegate')) : r.updated === 1 ? tr('collegata a "{{label}}"', { label: m!.label }) : tr('collegate a "{{label}}"', { label: m!.label }), v2: skipped ? ` ${skipped}.` : '' }));
      clear();
      await onDone();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Select value={mandate} onChange={(e) => setMandate(e.target.value)} aria-label={tr('Mandato a cui collegare')} className="w-auto min-w-[220px]">
        <option value="">{tr('Scegli il mandato…')}</option>
        {mandates.map((m) => <option key={m.id} value={m.id}>{text(m)}</option>)}
      </Select>
      <Button disabled={busy || !mandate} onClick={() => void run(false)} variant="primary" size="sm"><Link2 className="w-3.5 h-3.5" aria-hidden="true" /> {tr('Collega al mandato')}</Button>
      <Button disabled={busy} onClick={() => void run(true)} size="sm"><Unlink className="w-3.5 h-3.5" aria-hidden="true" /> {tr('Scollega')}</Button>
    </>
  );
}
