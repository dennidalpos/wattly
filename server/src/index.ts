// Ingresso del server: se dalla pagina è stato chiesto un ripristino, prima mette al loro posto i dati (db/restore-exchange.ts), poi carica il
// resto, che appena importato apre il database.
import { DATA_DIR } from './db/paths.js';
import { restoreToFinish, settleRestore, trialFailed, type Settled } from './db/restore-exchange.js';
import { checkPort, PORT } from './port.js';
import { tellLauncher } from './services/system/launcher.js';

// Con la porta occupata un altro Wattly può avere aperti questi dati: non si sposta niente, e server.ts si ferma dicendolo
const free = await checkPort().then(() => true, () => false);
let found: Settled | null = free ? await settleRestore(DATA_DIR) : null;
if (!free && restoreToFinish(DATA_DIR)) {
  found = { kind: 'stop', text: `Un ripristino chiesto dalla pagina non è finito: Wattly lo finisce da solo appena parte, e nessun dato è perso. Adesso la porta ${PORT} è usata da un altro programma, forse un altro Wattly: chiuderlo, poi avviare di nuovo questo.` };
}
if (found?.kind === 'stop') {
  console.error(found.text);
  await tellLauncher({ wattly: 'reason', text: found.text });
  process.exit(1);
}
if (found?.kind === 'trial') await tellLauncher({ wattly: 'restoring', on: true });
try {
  await import('./server.js');
} catch (e) {
  trialFailed(DATA_DIR, e);
  throw e;
}
