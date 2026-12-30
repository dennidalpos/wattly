// Avvisi email delle scadenze: invio per agente, nessuna ripetizione, errori, password mai restituita.
// Server di posta finto su questo PC: nessuna email esce. Uso: node tests/reminders_e2e.mjs
import net from 'node:net';
import { adminSession, checker, localDay, PAGES, removeData, session, startServer, tempDataDir } from './helpers.mjs';

const DATA = tempDataDir('wattly_avvisi_');
const srv = startServer(DATA, 3417);
const c = checker();
const { check } = c;

/** SMTP minimo: raccoglie i messaggi; `reject` = destinatario rifiutato, `auth` = credenziali ricevute. */
const inbox = [];
const smtp = { reject: '', auth: [] };
const mailServer = net.createServer((sock) => {
  let buf = '';
  let data = false;
  let rcpt = '';
  const say = (t) => sock.write(`${t}\r\n`);
  sock.on('error', () => undefined);
  say('220 prova');
  sock.on('data', (d) => {
    buf += d.toString('utf8');
    for (;;) {
      if (data) {
        const end = buf.indexOf('\r\n.\r\n');
        if (end < 0) return;
        inbox.push({ to: rcpt, raw: buf.slice(0, end) });
        buf = buf.slice(end + 5); data = false; say('250 ok');
        continue;
      }
      const nl = buf.indexOf('\r\n');
      if (nl < 0) return;
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 2);
      if (/^EHLO/i.test(line)) sock.write('250-prova\r\n250 AUTH PLAIN\r\n');
      else if (/^AUTH PLAIN/i.test(line)) { smtp.auth.push(Buffer.from(line.split(' ')[2], 'base64').toString().split('\0').slice(1).join(':')); say('235 ok'); }
      else if (/^RCPT/i.test(line)) { rcpt = /<(.+?)>/.exec(line)[1]; say(rcpt === smtp.reject ? '550 no' : '250 ok'); }
      else if (/^DATA/i.test(line)) { data = true; say('354 vai'); }
      else if (/^QUIT/i.test(line)) { say('221 ciao'); sock.end(); }
      else say('250 ok');
    }
  });
});
await new Promise((ok) => mailServer.listen(0, '127.0.0.1', ok));

/** Testo del messaggio, tolte le codifiche per la posta. */
const text = (m) => {
  const body = m.raw.replace(/=\r\n/g, '').replace(/(?:=[0-9A-F]{2})+/g, (x) => Buffer.from(x.replace(/=/g, ''), 'hex').toString('utf8'));
  return body + (m.raw.match(/base64\r\n\r\n([A-Za-z0-9+/=\r\n]+)/g) || []).map((b) => Buffer.from(b.split('\r\n\r\n')[1], 'base64').toString('utf8')).join('\n');
};

try {
  await srv.ready();
  const A = await adminSession(srv.base);
  const agent = async (username, email) => (await A.call('POST', '/api/users', { profileUnlocked: true, username, fullName: `Agente ${username}`, password: 'Provvisoria1', email })).body;
  await agent('uno', 'uno@example.com');
  await agent('due', 'due@example.com');
  await agent('tre', '');
  const as = async (u) => { const s = session(srv.base); await s.login(u, 'Provvisoria1', 'AgenteProva2027'); return s; };
  const [U1, U2, U3] = [await as('uno'), await as('due'), await as('tre')];
  const add = async (S, name, days, extra = {}) => {
    const cl = (await S.call('POST', '/api/clients', { clientType: 'PRIVATE', displayName: name, ...extra })).body.client;
    if (days == null) return { cl };
    const r = await S.call('POST', '/api/contracts', { clientId: cl.id, supplierName: 'Alfa Energia', commodity: 'LUCE', status: 'ATTIVO', expiryDate: localDay(days) });
    if (r.status !== 201) throw new Error(`pratica: ${r.status} ${JSON.stringify(r.body)}`);
    return { cl, k: r.body.contract };
  };
  const near = await add(U1, 'CLIENTE <VICINO>', 10);
  await add(U1, 'CLIENTE MEDIO', 45);
  await add(U1, 'CLIENTE TRE MESI', 90);
  await add(U1, 'CLIENTE LONTANO', 150);
  await add(U1, 'CLIENTE SCADUTO', -5);
  await add(U1, 'CLIENTE DOCUMENTO', null, { docScadenza: localDay(20) });
  await add(U2, 'CLIENTE DI DUE', 25);
  await add(U3, 'CLIENTE DI TRE', 25);
  // Fine del mandato e documento del mandato: avvisano solo l'agente che lo ha
  const agency = (await U2.call('POST', '/api/mandates/agencies', { name: 'Agenzia Prova' })).body.agency;
  const mandate = (await U2.call('POST', '/api/mandates', { kind: 'AGENZIA', agencyId: agency.id, endDate: localDay(40) })).body.mandate;
  const letter = new FormData();
  letter.append('expiryDate', localDay(15));
  letter.append('files', new Blob(['%PDF-1.4']), 'lettera.pdf');
  await U2.call('POST', `/api/record-files?owner=mandate&ownerId=${mandate.id}`, letter);
  const list = new FormData();
  list.append('expiryDate', localDay(16));
  list.append('files', new Blob(['%PDF-1.4']), 'listino.pdf');
  await U2.call('POST', `/api/record-files?owner=agency&ownerId=${agency.id}`, list);

  // Spento di partenza, solo per chi gestisce le impostazioni
  const first = (await A.call('GET', '/api/reminders')).body;
  check(first.settings.enabled === false && !first.settings.host, 'spento finché non si attiva');
  check((await U1.call('GET', '/api/reminders')).status === 403 && (await U1.call('POST', '/api/reminders/run')).status === 403, 'agente: impostazioni e invio negati');
  check((await A.call('POST', '/api/reminders/run')).status === 502 && inbox.length === 0, 'senza server di posta non parte nulla');
  const box = { enabled: true, hour: 0, host: '127.0.0.1', port: mailServer.address().port, security: 'none', user: 'avvisi', from: 'avvisi@example.com', appUrl: 'http://wattly.example.com:3000/' };
  const noHost = await A.call('PUT', '/api/reminders', { ...box, host: '' });
  check(noHost.status === 400 && noHost.body.field === 'host', 'attivazione senza server di posta rifiutata');
  const saved = await A.call('PUT', '/api/reminders', { ...box, password: 'segreta-di-prova' });
  check(saved.status === 200 && saved.body.settings.hasPassword === true && !JSON.stringify(saved.body).includes('segreta') && saved.body.settings.secret === undefined, 'password salvata e mai restituita', JSON.stringify(saved.body.settings));
  const all = (await A.call('GET', '/api/settings')).body;
  check(!JSON.stringify(all).includes('example.com'), 'casella assente dalle impostazioni generali');

  // Prova
  check((await A.call('POST', '/api/reminders/test', { to: 'prova@example.com' })).status === 200 && inbox.at(-1)?.to === 'prova@example.com', 'messaggio di prova');
  check(smtp.auth.at(-1) === 'avvisi:segreta-di-prova', 'accesso alla casella con la password salvata');
  inbox.length = 0;

  // Invio: ognuno solo il suo
  const run = await A.call('POST', '/api/reminders/run');
  const m1 = inbox.find((m) => m.to === 'uno@example.com');
  const m2 = inbox.find((m) => m.to === 'due@example.com');
  check(run.status === 200 && inbox.length === 2 && run.body.sent === 2 && run.body.items === 8, 'una email per agente', JSON.stringify(run.body));
  check(run.body.withoutEmail.join() === 'Agente tre', 'agente senza email segnalato', JSON.stringify(run.body.withoutEmail));
  const t1 = m1 ? text(m1) : '';
  check(/CLIENTE <VICINO>/.test(t1) && /MEDIO/.test(t1) && /CLIENTE DOCUMENTO/.test(t1) && !/LONTANO|SCADUTO|DI DUE/.test(t1), 'solo le proprie scadenze entro 120 giorni', t1.slice(0, 400));
  check(/Entro 120 giorni:[^\n]*\r?\n[^\n]*CLIENTE TRE MESI/.test(t1) && /a 120 giorni, una a 60 e una a 30/.test(t1), 'oltre 60 giorni: gruppo a 120', t1.slice(0, 600));
  check(/CLIENTE &#60;VICINO&#62;/.test(t1) && t1.includes(`http://wattly.example.com:3000/clienti/${near.cl.id}`), 'nome reso sicuro e collegamento alla scheda');
  check(m2 && /DI DUE/.test(text(m2)) && !/VICINO/.test(text(m2)), 'il secondo agente vede solo i suoi');
  check(m2 && /Fine del mandato/.test(text(m2)) && /lettera\.pdf/.test(text(m2)) && text(m2).includes('http://wattly.example.com:3000/fornitori/mandati') && !/Fine del mandato/.test(t1), 'mandato e suo documento in scadenza: solo al loro agente');
  check(m2 && /listino\.pdf/.test(text(m2)) && text(m2).includes(`http://wattly.example.com:3000/fornitori/agenzie/a:${agency.id}/documenti`), 'documento di un\'agenzia in scadenza: il collegamento apre i suoi documenti');
  // Un indirizzo che non esiste più aprirebbe «Pagina non trovata»: si guardano tutti quelli scritti nelle email
  const links = inbox.flatMap((m) => [...text(m).matchAll(/http:\/\/wattly\.example\.com:3000(\/[^\s"<?&]*)/g)].map((x) => x[1]));
  const lost = links.filter((x) => !PAGES.includes(x) && !/^\/clienti\/\d+(\/(utenze|pratiche|cronologia|allegati))?$|^\/fornitori\/agenzie\/a:\d+\/documenti$/.test(x));
  check(links.length > 3 && lost.length === 0, 'collegamenti delle email: tutti a pagine che ci sono', lost.join(', ') || String(links.length));

  // Nessuna ripetizione; una data cambiata riparte
  inbox.length = 0;
  const again = await A.call('POST', '/api/reminders/run');
  check(again.status === 200 && again.body.sent === 0 && inbox.length === 0, 'nessuna ripetizione');
  const upd = await U1.call('PUT', `/api/contracts/${near.k.id}`, { ...near.k, expiryDate: localDay(12) });
  await A.call('POST', '/api/reminders/run');
  check(upd.status === 200 && inbox.length === 1 && /VICINO/.test(text(inbox[0])) && !/MEDIO/.test(text(inbox[0])), 'scadenza cambiata: nuovo avviso', `${upd.status} ${inbox.length}`);

  // Indirizzo rifiutato: gli altri ricevono, la scadenza resta da segnalare
  inbox.length = 0;
  await add(U1, 'NUOVO UNO', 8);
  await add(U2, 'NUOVO DUE', 8);
  smtp.reject = 'due@example.com';
  const partial = await A.call('POST', '/api/reminders/run');
  check(partial.status === 502 && inbox.length === 1 && inbox[0].to === 'uno@example.com', 'indirizzo rifiutato: gli altri ricevono', JSON.stringify(partial.body));
  smtp.reject = '';
  inbox.length = 0;
  await A.call('POST', '/api/reminders/run');
  check(inbox.length === 1 && inbox[0].to === 'due@example.com', 'la scadenza non avvisata si ritenta');

  // Altro server senza riscrivere la password: quella salvata si toglie
  const moved = await A.call('PUT', '/api/reminders', { ...box, host: 'localhost' });
  check(moved.body.settings.hasPassword === false, 'server cambiato: password da riscrivere');
  const count = smtp.auth.length;
  check((await A.call('POST', '/api/reminders/test', { to: 'prova@example.com' })).status === 502 && smtp.auth.length === count, 'nessun accesso senza password');
  await A.call('PUT', '/api/reminders', { ...box, port: 1, user: '' });
  const down = await A.call('POST', '/api/reminders/test', { to: 'prova@example.com' });
  check(down.status === 502 && /Collegamento al server di posta/.test(down.body.error), 'server spento: errore chiaro', down.body.error);
} catch (e) {
  c.fail();
  console.error(e);
} finally {
  srv.stop();
  mailServer.close();
  await removeData(DATA);
}
console.log(c.ok ? 'AVVISI E2E: TUTTO OK' : 'AVVISI E2E: ERRORI');
process.exit(c.ok ? 0 : 1);
