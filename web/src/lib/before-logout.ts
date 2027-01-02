/** Salvataggi ancora in attesa (es. preferenze appena cambiate), da finire prima di uscire dall'account. */
const pending = new Set<() => Promise<unknown>>();

export function onBeforeLogout(save: () => Promise<unknown>): () => void {
  pending.add(save);
  return () => { pending.delete(save); };
}

/** Li aspetta al massimo 2 secondi: un server lento o un errore non impediscono di uscire. */
export async function finishBeforeLogout(): Promise<void> {
  await Promise.race([Promise.allSettled([...pending].map((save) => save())), new Promise((r) => { setTimeout(r, 2000); })]);
}
