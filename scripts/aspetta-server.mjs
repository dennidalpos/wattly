// Aspetta che Wattly risponda, poi finisce con codice 0: avvia_app.bat apre il browser solo dopo, altrimenti sui PC lenti
// la pagina si aprirebbe prima del server e resterebbe in errore.
// Se intanto ne parte un altro per lo stesso indirizzo (avvia_app.bat rilanciato), il browser lo apre l'ultimo, una volta sola.
// Chi è stato sostituito resta in attesa: se l'ultimo si chiude prima del tempo, uno di loro si riprende il turno.
// Uso (dalla cartella del progetto):  node scripts/aspetta-server.mjs http://127.0.0.1:3000   [secondi, di norma 120]
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';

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

// Il turno sta in un file dei temporanei, non in data/; se non si può scrivere si aspetta comunque
const turn = path.join(os.tmpdir(), `wattly-attesa-${url.host.replace(/[^\w.-]/g, '_')}.txt`);
const token = `${process.pid}-${Date.now()}`;
let taken = true;
const write = (text) => { try { fs.writeFileSync(turn, text); } catch { taken = false; } };
// Chi ha il turno, oppure `fatto …` quando il browser è stato aperto. Vuoto: un altro lo sta scrivendo proprio ora
const holder = () => {
  if (!taken) return token;
  try { return fs.readFileSync(turn, 'utf8'); } catch { return token; }
};
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
write(token);

const limit = Date.now() + Number(seconds) * 1000;
let open = false;
for (;;) {
  const ready = await answers();
  const now = holder();
  if (now.startsWith('fatto ')) break;
  // Il turno preso da chi non c'è più si usa dal giro dopo: se due lo prendono insieme, resta a chi ha scritto per ultimo
  if (now && now !== token && !alive(Number.parseInt(now, 10))) write(token);
  else if (ready && now === token) {
    write(`fatto ${token}`);
    open = true;
    break;
  }
  if (Date.now() >= limit) {
    if (!ready && now === token) console.error('Wattly non risponde ancora: il browser non è stato aperto. Vedere i messaggi del server.');
    break;
  }
  await new Promise((r) => { setTimeout(r, 250); });
}
process.exitCode = open ? 0 : 1;
