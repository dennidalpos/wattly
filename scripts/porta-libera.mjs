// Con Wattly acceso non si compila: si toccherebbero i file che il server sta usando.
// Usato da prepara-avvio.mjs e, per `npm run build` a mano, da prima-di-compilare.mjs.
import net from 'node:net';

const PORT = Number(process.env.PORT || 3000);
const portBusy = () => new Promise((resolve) => {
  const s = net.connect(PORT, '127.0.0.1');
  s.once('connect', () => { s.destroy(); resolve(true); });
  s.once('error', () => resolve(false));
});

/** Se la porta è occupata lo dice ed esce con errore; `extra` è un'altra via d'uscita da aggiungere al messaggio. */
export async function fermaSeAcceso(extra = '') {
  if (!await portBusy()) return;
  console.error(`La porta ${PORT} è già in uso: Wattly è già acceso, oppure la usa un altro programma.`);
  console.error('Chiudere prima Wattly (Ctrl+C nella sua finestra) o l\'altro programma, poi riprovare. Non è stato modificato nulla.');
  if (extra) console.error(extra);
  process.exit(1);
}
