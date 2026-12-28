// Aggiornamento automatico: ogni connettore ha il suo giro, così un portale lento non ferma quelli di un altro modulo.
import { activeModules } from '../../plugins/index.js';
import type { PortalConnector, PortalSyncJob } from '../../plugins/types.js';
import { sqlite } from '../../db/connection.js';
import { automaticsPaused } from '../system/restore-outcome.js';
import { dueAccounts } from './portal-schedule.js';

/** Oltre questo tempo un aggiornamento non si aspetta più: gli altri accessi non restano fermi per lui. */
const MAX_WAIT_MS = 3 * 60 * 60_000;

/** Segnato come fatto, con l'errore: altrimenti ripartirebbe ogni dieci minuti. */
function markFailed(userId: number, portalId: number, error: string): void {
  const now = new Date().toISOString();
  sqlite.prepare("UPDATE portal_accounts SET last_sync_at = ?, last_sync_status = 'error', last_error = ?, updated_at = ? WHERE user_id = ? AND portal_id = ?").run(now, error, now, userId, portalId);
}

/** Un giro: gli accessi da aggiornare adesso, uno alla volta per non sovraccaricare il portale. */
export async function updateDue(connector: PortalConnector, pause = 5000, maxWait = MAX_WAIT_MS): Promise<void> {
  for (const { userId, portalId } of dueAccounts(new Date(), connector.adapter)) {
    // Mentre si aspettavano gli altri può essere stato aggiornato a mano, spento o scollegato
    if (!dueAccounts(new Date(), connector.adapter).some((a) => a.userId === userId && a.portalId === portalId)) continue;
    try {
      let job: PortalSyncJob | undefined = connector.startSync(userId, portalId, { trigger: 'automatica' });
      const limit = Date.now() + maxWait;
      while (job?.status === 'running' && Date.now() < limit) {
        await new Promise((r) => { setTimeout(r, pause); });
        job = connector.getJob(userId, portalId); // non lo conosce più: finito
      }
      if (job?.status === 'running') {
        console.error(`[AutoSync] ${connector.adapter}: aggiornamento non finito in tempo, si passa al prossimo`);
        markFailed(userId, portalId, 'L\'aggiornamento automatico non è finito in tempo: riprova con «Aggiorna ora»');
      }
    } catch (e) {
      console.error(`[AutoSync] ${connector.adapter}:`, e);
      markFailed(userId, portalId, 'Il modulo che legge questo portale ha dato un errore: i dettagli sono nel registro di Wattly');
    }
  }
}

export function startPortalScheduler(): void {
  for (const m of activeModules) {
    const connector = m.plugin.portal;
    if (!connector) continue;
    let ticking = false; // un giro lungo non si accavalla con il successivo
    const tick = async () => {
      if (ticking || automaticsPaused()) return;
      ticking = true;
      try { await updateDue(connector); } catch (e) { console.error('[AutoSync]', (e as Error).message); } finally { ticking = false; }
    };
    setTimeout(tick, 60_000);
    setInterval(tick, 10 * 60_000);
  }
}
