/** Esegue la stessa operazione su più righe, una dopo l'altra (non di colpo: il server resta leggero e l'ordine è chiaro). */
export async function runEach<T>(rows: T[], op: (row: T) => Promise<unknown>, nameOf: (row: T) => string): Promise<{ ok: number; failed: Array<{ name: string; message: string }> }> {
  let ok = 0;
  const failed: Array<{ name: string; message: string }> = [];
  for (const row of rows) {
    try {
      await op(row);
      ok++;
    } catch (e) {
      failed.push({ name: nameOf(row), message: (e as Error).message });
    }
  }
  return { ok, failed };
}
