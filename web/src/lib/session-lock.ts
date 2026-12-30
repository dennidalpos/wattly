import { useSyncExternalStore } from 'react';
import { api, ApiError, LOCK_EVENT, sessionLocked, setSessionLocked } from '../api/client';

/** Finestre dello stesso browser, quindi con lo stesso accesso: si bloccano e si sbloccano insieme. Decide comunque il server. */
type Message = 'active' | 'locked' | 'unlocked';
const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('wattly-session');
export const tellOtherWindows = (what: Message): void => { channel?.postMessage(what); };
export function onOtherWindows(hear: (what: Message) => void): () => void {
  const on = (e: MessageEvent<Message>) => { hear(e.data); };
  channel?.addEventListener('message', on);
  return () => { channel?.removeEventListener('message', on); };
}
onOtherWindows((what) => { if (what !== 'active') setSessionLocked(what === 'locked'); });

let sending: Promise<void> = Promise.resolve();
let pending = false;
/** Blocca subito la vista e poi la sessione sul server, riprovando finché risponde: senza, ricaricando la pagina si rientrerebbe. */
export function lockSession(): void {
  if (sessionLocked()) return;
  setSessionLocked(true);
  tellOtherWindows('locked');
  pending = true;
  sending = (async () => {
    while (sessionLocked()) {
      try { await api('/api/auth/lock', { method: 'POST' }); break; } catch (e) {
        if (e instanceof ApiError && e.status === 401) break; // sessione già finita: per rientrare serve comunque la password
        await new Promise((r) => { setTimeout(r, 2000); });
      }
    }
    pending = false;
  })();
}
export async function unlockSession(password: string): Promise<void> {
  // Il blocco ancora in viaggio non deve arrivare dopo lo sblocco
  await Promise.race([sending, new Promise((r) => { setTimeout(r, 3000); })]);
  await api('/api/auth/unlock', { method: 'POST', body: JSON.stringify({ password }) });
  setSessionLocked(false);
  tellOtherWindows('unlocked');
}

/** Tiene viva la sessione bloccata; `ended` se il server dice che è finita. Con la rete assente non succede niente. */
export async function keepAlive(ended: () => void): Promise<void> {
  if (pending) return;
  try {
    const { locked } = await api<{ locked?: boolean }>('/api/auth/me');
    if (!locked) setSessionLocked(false);
  } catch (e) { if (e instanceof ApiError && e.status === 401) ended(); }
}

const subscribe = (l: () => void) => { window.addEventListener(LOCK_EVENT, l); return () => { window.removeEventListener(LOCK_EVENT, l); }; };
export const useSessionLocked = (): boolean => useSyncExternalStore(subscribe, sessionLocked);
