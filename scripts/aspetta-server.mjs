// Aspetta che Wattly risponda, poi finisce con codice 0: avvia_app.bat apre il browser solo dopo, altrimenti sui PC lenti
// la pagina si aprirebbe prima del server e resterebbe in errore.
// Uso (dalla cartella del progetto):  node scripts/aspetta-server.mjs http://127.0.0.1:3000   [secondi, di norma 120]
import http from 'node:http';
import https from 'node:https';

const [base, seconds = '120'] = process.argv.slice(2);
const url = new URL('/api/health', base);
// Si chiede una pagina e non solo la porta: all'avvio il server la apre e richiude per prova.
// Il certificato dell'ufficio è fatto in casa: qui conta solo che il server risponda.
const answers = () => new Promise((resolve) => {
  const options = { timeout: 2_000, agent: false, rejectUnauthorized: false };
  const req = (url.protocol === 'https:' ? https : http).get(url, options, (res) => { res.resume(); resolve(res.statusCode === 200); });
  req.once('timeout', () => req.destroy());
  req.once('error', () => resolve(false));
  req.once('close', () => resolve(false));
});

const limit = Date.now() + Number(seconds) * 1000;
let ready = await answers();
while (!ready && Date.now() < limit) {
  await new Promise((r) => { setTimeout(r, 250); });
  ready = await answers();
}
if (!ready) console.error('Wattly non risponde ancora: il browser non è stato aperto. Vedere i messaggi del server.');
process.exitCode = ready ? 0 : 1;
