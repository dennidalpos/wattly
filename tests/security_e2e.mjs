// Protezioni dell'audit 19/12/2026: tipo dei file serviti, intestazioni, CORS, errori, registro attività, backup completo.
// Cartella dati temporanea. Uso (da app/): node tests/security_e2e.mjs
import fs from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { adminSession, checker, localDay, removeData, requireServer, session, startServer, tempDataDir } from './helpers.mjs';
import { fakeHeic } from './heic.mjs';

// Cartella che inizia con un punto: gli scaricamenti devono funzionare anche lì (Express 5 di suo li rifiuta)
const DATA = tempDataDir('.wattly_sicurezza_');
const BACKUP = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_backup_'));
// Cartelle private finte: il backup le copia con la data del giorno
const PRIVATE = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_privato_'));
fs.mkdirSync(path.join(PRIVATE, 'documentazione', 'strumenti'), { recursive: true });
fs.writeFileSync(path.join(PRIVATE, 'documentazione', 'strumenti', 'note.md'), 'prima');
// Chiave di cifratura finta: senza quel file le password salvate non si leggono più, quindi deve essere nella copia
const KEY = Buffer.alloc(32, 7).toString('base64');
fs.writeFileSync(path.join(DATA, '.secret.key'), KEY);
const srv = startServer(DATA, 3393, { WATTLY_PRIVATE_ROOT: PRIVATE });
const c = checker();
const { check } = c;
try {
  await srv.ready();
  const A = await adminSession(srv.base, 'SecTest/1.0');
  const cl = (await A.call('POST', '/api/clients', { clientType: 'PRIVATE', displayName: 'PROVA SICUREZZA' })).body.client;

  // Intestazioni e CORS
  const home = await fetch(srv.base + '/', { headers: { Origin: 'http://sito-esterno.test' } });
  check(/script-src 'self'/.test(home.headers.get('content-security-policy') || ''), 'CSP presente');
  check(home.headers.get('x-frame-options') === 'SAMEORIGIN' && home.headers.get('x-content-type-options') === 'nosniff', 'X-Frame-Options e nosniff');
  check(!home.headers.get('access-control-allow-origin') && !home.headers.get('x-powered-by'), 'nessun CORS né X-Powered-By');

  // File HTML travestito da PDF: servito come PDF, mai come pagina
  const fd = new FormData();
  fd.append('clientId', String(cl.id));
  fd.append('files', new Blob(['<html><script>alert(1)</script></html>'], { type: 'text/html' }), 'trappola.pdf');
  const up = await A.call('POST', '/api/media/upload', fd);
  check(up.status === 201, 'upload');
  const v = await A.call('GET', `/api/media/${up.body.files[0].id}/view`);
  check(v.headers.get('content-type') === 'application/pdf', 'tipo dal nome del file, non da quanto dichiarato', v.headers.get('content-type'));
  const dl = await A.call('GET', `/api/media/${up.body.files[0].id}/download`);
  check(dl.status === 200 && (dl.headers.get('content-disposition') || '').startsWith('attachment') && dl.body.length > 0, 'allegato scaricato', dl.status);
  // File Word: solo scaricamento
  const fd2 = new FormData();
  fd2.append('clientId', String(cl.id));
  fd2.append('files', new Blob(['PK prova']), 'perché è così.docx');
  const up2 = await A.call('POST', '/api/media/upload', fd2);
  const v2 = await A.call('GET', `/api/media/${up2.body.files[0].id}/view`);
  check((v2.headers.get('content-disposition') || '').startsWith('attachment'), 'formati non visualizzabili: solo scaricamento');
  check(up2.body.files[0].originalName === 'perché è così.docx', 'nome del file con accenti conservato', up2.body.files[0].originalName);
  // Estensione non ammessa
  const fd3 = new FormData();
  fd3.append('clientId', String(cl.id));
  fd3.append('files', new Blob(['<svg/>']), 'immagine.svg');
  check((await A.call('POST', '/api/media/upload', fd3)).status === 400, 'estensione non ammessa: 400');
  // Utenza di un altro cliente
  const other = (await A.call('POST', '/api/clients', { clientType: 'PRIVATE', displayName: 'ALTRO' })).body.client;
  const osp = (await A.call('POST', '/api/supply-points', { clientId: other.id, commodity: 'LUCE', code: 'IT001E11111111' })).body.supplyPoint;
  const fd4 = new FormData();
  fd4.append('clientId', String(cl.id));
  fd4.append('supplyPointId', String(osp.id));
  fd4.append('files', new Blob(['%PDF-1.4']), 'x.pdf');
  const up4 = await A.call('POST', '/api/media/upload', fd4);
  check(up4.status >= 400, 'utenza di un altro cliente rifiutata', up4.status);

  // Foto HEIC: anteprima JPEG con gli stessi permessi del file, originale intatto
  const addPhoto = async (name, data) => {
    const f = new FormData();
    f.append('clientId', String(cl.id));
    f.append('files', new Blob([data]), name);
    return (await A.call('POST', '/api/media/upload', f)).body.files[0];
  };
  const photo = fakeHeic({ turned: true });
  const heic = await addPhoto('città.HEIC', photo);
  const stored = path.join(DATA, 'uploads', heic.storedPath);
  const pv = await A.call('GET', `/api/media/${heic.id}/preview`);
  check(pv.status === 200 && pv.headers.get('content-type') === 'image/jpeg' && pv.headers.get('x-content-type-options') === 'nosniff', 'foto HEIC: anteprima JPEG', pv.status);
  const { createCanvas, loadImage } = requireServer('@napi-rs/canvas');
  const img = await loadImage(pv.body);
  const g = createCanvas(img.width, img.height).getContext('2d');
  g.drawImage(img, 0, 0);
  const [top, bottom] = [g.getImageData(48, 10, 1, 1).data, g.getImageData(48, 150, 1, 1).data];
  check(img.width === 96 && img.height === 160 && top[2] > 200 && top[0] < 50 && bottom[0] > 200 && bottom[2] < 50, 'foto HEIC: colori giusti e già girata', `${img.width}x${img.height} ${top} ${bottom}`);
  const original = await A.call('GET', `/api/media/${heic.id}/download`);
  check(original.body.equals(photo) && fs.readFileSync(stored).equals(photo) && fs.readdirSync(path.dirname(stored)).filter((f) => /citt/.test(f)).length === 1, 'foto HEIC: originale intatto e scaricabile, nessuna copia salvata');
  await A.call('POST', '/api/users', { username: 'altroagente', fullName: 'ALTRO AGENTE', password: 'Provvisoria1' });
  const other2 = session(srv.base, 'SecTest/1.0');
  await other2.login('altroagente', 'Provvisoria1', 'AgenteProva2027');
  for (const what of ['view', 'preview']) check((await other2.call('GET', `/api/media/${heic.id}/${what}`)).status === 403, `foto HEIC di un altro agente: ${what} negato`);
  // Caricamenti rifiutati: nessun file lasciato, nemmeno la cartella
  const folder = (id) => { const d = path.join(DATA, 'uploads', String(id)); return fs.existsSync(d) ? fs.readdirSync(d).length : -1; };
  const sendTo = (who, id, extra = {}) => {
    const f = new FormData();
    for (const [k, v] of Object.entries({ clientId: String(id), ...extra })) f.append(k, v);
    f.append('files', new Blob(['%PDF-1.4']), 'prova.pdf');
    return who.call('POST', '/api/media/upload', f);
  };
  const alien = (await A.call('POST', '/api/clients', { clientType: 'PRIVATE', displayName: 'SENZA FILE' })).body.client;
  check((await sendTo(other2, alien.id)).status === 403 && folder(alien.id) === -1, 'allegato a un cliente altrui: negato prima di scrivere il file', folder(alien.id));
  const before = folder(cl.id);
  const badDay = await sendTo(A, cl.id, { expiryDate: 'domani' });
  check(badDay.status === 400 && badDay.body.field === 'expiryDate' && folder(cl.id) === before, 'allegato con una data che non esiste: rifiutato, nessun file', JSON.stringify(badDay.body));
  const dated = (await sendTo(A, cl.id, { expiryDate: '31/12/2027' })).body.files[0];
  check(dated.expiryDate === '2027-12-31', 'allegato: data in forma standard', dated.expiryDate);
  const patched = await A.call('PATCH', `/api/media/${dated.id}`, { expiryDate: '2027-02-30' });
  check(patched.status === 400 && (await A.call('PATCH', `/api/media/${dated.id}`, { expiryDate: '' })).status === 200, 'allegato: data sbagliata rifiutata, vuota ammessa', patched.status);
  // Cartella al posto del file: non si può leggere, ma la risposta arriva
  const broken = path.join(DATA, 'uploads', dated.storedPath);
  fs.rmSync(broken); fs.mkdirSync(broken);
  const unread = await Promise.race([A.call('GET', `/api/media/${dated.id}/view`), new Promise((r) => setTimeout(() => r({ status: 'nessuna risposta' }), 8000))]);
  check(unread.status >= 400 && !JSON.stringify(unread.body ?? '').includes(DATA.split(path.sep).at(-1)), 'file che non si legge: errore, senza il percorso sul server', `${unread.status} ${JSON.stringify(unread.body)}`);
  // Fornitore ".." in modulistica: il file resta nella cartella della modulistica
  const up5 = new FormData();
  up5.append('supplierSlug', '..'); up5.append('category', 'CTE');
  up5.append('file', new Blob(['%PDF-1.4']), 'fuori.pdf');
  const slug = await A.call('POST', '/api/modulistica/upload', up5);
  const strays = fs.readdirSync(DATA, { recursive: true }).map(String).filter((f) => f.endsWith('fuori.pdf') && !f.startsWith('modulistica'));
  check(slug.status < 500 && strays.length === 0, 'modulistica: nessun file fuori dalla sua cartella', strays.join());

  // Due documenti sullo stesso file (li può creare un'importazione): eliminarne uno non lo toglie all'altro
  {
    const pair = new DatabaseSync(path.join(DATA, 'wattly.db'));
    pair.exec('PRAGMA busy_timeout = 5000');
    const first = pair.prepare("SELECT id, local_path AS p FROM modulistica_items WHERE file_name = 'fuori.pdf'").get();
    const twin = Number(pair.prepare("INSERT INTO modulistica_items (supplier_label, folder_path, file_name, category, is_local, local_path, synced_at) VALUES ('x', '', 'gemello.pdf', 'CTE', 1, ?, 'x')").run(first.p).lastInsertRowid);
    pair.close();
    const shared = path.join(DATA, 'modulistica', first.p);
    await A.call('DELETE', `/api/modulistica/${first.id}`);
    const still = fs.existsSync(shared);
    await A.call('DELETE', `/api/modulistica/${twin}`);
    check(still && !fs.existsSync(shared), 'documento eliminato: il file resta finché lo usa un altro, poi va via', `${still} ${fs.existsSync(shared)}`);
  }

  // Indirizzi già presenti: solo quelli dei propri clienti
  await A.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'RISERVATO', nome: 'UNO', residenzaVia: 'VIA RISERVATA', residenzaCiv: '9', residenzaComune: 'MANTOVA', residenzaProv: 'MN' });
  const savedFor = async (who) => (await who.call('GET', '/api/map/saved?q=VIA%20RISERV')).body.suggestions.length;
  check(await savedFor(A) === 1 && await savedFor(other2) === 0, 'indirizzi suggeriti: mai quelli dei clienti di altri');
  // Propri dati: solo quelli anagrafici, mai ruolo, nome utente o stato
  const self = await other2.call('PATCH', '/api/users/me', { nome: 'Altro', cognome: 'Agente', cellulare: '3331234567', role: 'admin', roleId: 1, username: 'capo', active: false, notes: 'x', newPassword: 'Cambiata2027' });
  const row = (await A.call('GET', '/api/users')).body.users.find((u) => u.username === 'altroagente');
  check(self.status === 200 && row?.cellulare === '3331234567' && row.role === 'agent' && row.active && !row.notes, 'propri dati: ruolo, utente, stato e note non si cambiano', JSON.stringify(self.body));
  check(!('notes' in (await other2.call('GET', '/api/users/me')).body.profile), 'propri dati: le note dell\'amministratore non si vedono');
  check((await other2.call('PATCH', '/api/users/me', { codiceFiscale: 'SBAGLIATO' })).status === 400, 'propri dati: codice fiscale errato rifiutato');
  check((await other2.call('GET', '/api/users')).status === 403, 'propri dati: gli altri utenti restano riservati');
  check((await session(srv.base, 'SecTest/1.0').call('GET', `/api/media/${heic.id}/preview`)).status === 401, 'foto HEIC senza accesso: 401');
  for (const [label, data, status] of [['finta', 'non una foto vera', 422], ['troncata', photo.subarray(0, 300), 422], ['vuota', '', 422], ['enorme', fakeHeic({ declared: [20000, 20000] }), 413]]) {
    const r = await A.call('GET', `/api/media/${(await addPhoto(`${label}.heic`, data)).id}/preview`);
    check(r.status === status && String(r.body.error).startsWith('Anteprima non disponibile: la foto'), `foto HEIC ${label}: ${status} con spiegazione`, JSON.stringify(r.body));
  }
  check((await A.call('GET', `/api/media/${up.body.files[0].id}/preview`)).status === 415, 'anteprima convertita solo per HEIC');
  fs.rmSync(stored);
  check((await A.call('GET', `/api/media/${heic.id}/preview`)).status === 404, 'foto HEIC mancante sul disco: 404');
  await A.call('DELETE', `/api/media/${heic.id}`);

  // Errori
  const bad = await A.call('POST', '/api/clients', '{rotto');
  check(bad.status === 400 && !/Unexpected|JSON/.test(bad.body.error), 'JSON non valido: 400 senza dettagli tecnici', bad.body.error);

  // Registro attività
  const mapSearch = await A.call('POST', '/api/map/locate', { address: '' });
  check(mapSearch.status === 400 && !(await A.call('GET', '/api/audit')).body.rows.some((r) => r.path.startsWith('/api/map')), 'registro: le ricerche sulla mappa non compaiono', String(mapSearch.status));
  const log = (await A.call('GET', '/api/audit')).body.rows;
  check(log.some((r) => r.path === '/api/media/upload' && r.userName === 'AMMINISTRATORE'), 'registro: caricamenti con utente');
  check(log.some((r) => r.path === '/api/auth/login' && r.userName === 'admin'), 'registro: accesso con nome usato');
  // Lo stesso indirizzo scritto in altri modi: il server risponde, quindi la riga e il nome ci devono essere
  const rawLogin = (target, login) => new Promise((resolve, reject) => {
    const body = JSON.stringify({ login, password: 'sbagliata' });
    const { hostname, port } = new URL(srv.base);
    const r = http.request({ hostname, port, method: 'POST', path: target, headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
    r.on('error', reject);
    r.end(body);
  });
  const spelled = { maiuscole: '/API/auth/login', 'maiuscole-in-mezzo': '/api/AUTH/login', 'barra-finale': '/api/auth/login/', 'indirizzo-completo': `${srv.base}/api/auth/login` };
  const answers = [];
  for (const [name, target] of Object.entries(spelled)) answers.push(await rawLogin(target, name));
  const written = await A.call('POST', '/API/clients', { clientType: 'PRIVATE', displayName: 'SCRITTO IN MAIUSCOLO' });
  await A.call('POST', '/API/MAP/locate/', { address: '' });
  await A.call('PUT', '/API/preferences', {});
  const rows = (await A.call('GET', '/api/audit?limit=500')).body.rows;
  const lost = Object.keys(spelled).filter((name) => !rows.some((r) => r.userName === name && r.status === 401));
  check(answers.join() === '401,401,401,401' && lost.length === 0, 'registro: accesso scritto e con il nome, comunque sia scritto l\'indirizzo', `${answers} mancano: ${lost}`);
  check(written.status === 201 && rows.some((r) => r.path === '/API/clients' && r.userName === 'AMMINISTRATORE'), 'registro: una modifica a /API/ lascia la sua riga', String(written.status));
  check(!rows.some((r) => /^\/api\/(map|preferences)/i.test(r.path)), 'registro: mappa e preferenze restano fuori anche in maiuscolo');
  // Filtro per giorno: vale il giorno del PC, non quello UTC (in Italia mezzanotte e mezza è ancora ieri per UTC)
  const now = new Date();
  const logDb = new DatabaseSync(path.join(DATA, 'wattly.db'));
  logDb.exec('PRAGMA busy_timeout = 5000');
  for (const [d, h, m, name] of [[0, 0, 30, 'oggi-presto'], [-1, 23, 30, 'ieri-tardi']]) logDb.prepare("INSERT INTO audit_log (at, user_name, method, path, status) VALUES (?, 'Prova', 'POST', ?, 200)").run(new Date(now.getFullYear(), now.getMonth(), now.getDate() + d, h, m).toISOString(), `/api/prova/${name}`);
  logDb.close();
  const onDay = async (from, to) => (await A.call('GET', `/api/audit?limit=500&from=${from}&to=${to}`)).body.rows.map((r) => r.path.split('/prova/')[1]).filter(Boolean).join();
  check(await onDay(localDay(), localDay()) === 'oggi-presto' && await onDay(localDay(-1), localDay(-1)) === 'ieri-tardi', 'registro: il filtro per giorno segue l\'orologio del PC', `${await onDay(localDay(), localDay())} | ${await onDay(localDay(-1), localDay(-1))}`);
  check((await A.call('GET', '/api/audit?from=domani')).status === 400, 'registro: giorno non valido rifiutato');
  const fail = await session(srv.base, 'SecTest/1.0').call('POST', '/api/auth/login', { login: 'admin', password: 'sbagliata' });
  check(fail.status === 401, 'login errato');
  check((await A.call('GET', '/api/audit?errors=1')).body.rows.some((r) => r.status === 401), 'registro: tentativo fallito');

  // Backup completo in una cartella esterna
  await A.call('PUT', '/api/settings', { backupDir: BACKUP, backupKeep: 2 });
  // Copie messe a mano nella stessa cartella: non contano nella rotazione
  for (const n of ['wattly_prima_prova.db', 'wattly_prima_prova_2.db']) fs.writeFileSync(path.join(BACKUP, n), 'x');
  for (let i = 0; i < 3; i++) { const r = await A.call('POST', '/api/io/backup/run'); check(r.status === 200 && r.body.ok, `backup ${i + 1}`, r.body.error || ''); await new Promise((r) => setTimeout(r, 1100)); }
  const inBackup = fs.readdirSync(BACKUP);
  const slots = inBackup.filter((f) => /^backup_\d{2,3}_\d{4}-\d{2}-\d{2}_\d{6}$/.test(f)).sort();
  check(slots.length === 2 && inBackup.includes('wattly_prima_prova.db') && inBackup.includes('wattly_prima_prova_2.db'), 'rotazione: restano 2 copie automatiche e quelle messe a mano', inBackup.join(' '));
  // Cartelle private: copia datata, una nuova solo se qualcosa è cambiato
  const privBase = path.join(BACKUP, 'privato');
  const [today] = fs.readdirSync(privBase);
  const note = (d) => fs.readFileSync(path.join(privBase, d, 'documentazione', 'strumenti', 'note.md'), 'utf8');
  check(/^\d{4}-\d{2}-\d{2}$/.test(today) && note(today) === 'prima', 'cartelle private copiate', today);
  fs.renameSync(path.join(privBase, today), path.join(privBase, '2020-01-01'));
  await A.call('POST', '/api/io/backup/run');
  check(fs.readdirSync(privBase).length === 1, 'cartelle private non cambiate: nessuna copia nuova');
  fs.writeFileSync(path.join(PRIVATE, 'documentazione', 'strumenti', 'note.md'), 'seconda');
  await A.call('POST', '/api/io/backup/run');
  const dates = fs.readdirSync(privBase).sort();
  check(dates.length === 2 && note(dates[0]) === 'prima' && note(dates[1]) === 'seconda', 'cartelle private cambiate: copia nuova, la precedente resta', dates.join(' '));
  // Collegamenti nelle cartelle private, anche a una cartella che non c'è più: non si seguono, non fermano la copia e non la fanno sembrare cambiata
  const outside = path.join(PRIVATE, 'fuori');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'altro.txt'), 'x');
  fs.symlinkSync(outside, path.join(PRIVATE, 'documentazione', 'collegamento'), 'junction');
  fs.symlinkSync(path.join(PRIVATE, 'sparita'), path.join(PRIVATE, 'documentazione', 'rotto'), 'junction');
  fs.renameSync(path.join(privBase, dates[1]), path.join(privBase, '2020-01-02'));
  const linked = (await A.call('POST', '/api/io/backup/run')).body;
  const copies = fs.readdirSync(privBase).sort();
  check(linked.ok && copies.join() === '2020-01-01,2020-01-02' && !fs.existsSync(path.join(privBase, '2020-01-02', 'documentazione', 'collegamento')), 'collegamenti nelle cartelle private: copia riuscita, nessuna copia in più', `${linked.error ?? ''} ${copies}`);
  for (const l of ['collegamento', 'rotto']) fs.unlinkSync(path.join(PRIVATE, 'documentazione', l));
  const latestSlot = fs.readdirSync(BACKUP).filter((f) => /^backup_01_\d{4}-\d{2}-\d{2}_\d{6}$/.test(f)).sort()[0];
  const slotDir = path.join(BACKUP, latestSlot);
  const files = fs.readdirSync(path.join(slotDir, 'uploads', String(cl.id)));
  check(files.length >= 2, 'allegati copiati nel backup', files.length);
  const keyCopy = path.join(slotDir, '.secret.key');
  check(fs.existsSync(keyCopy) && fs.readFileSync(keyCopy, 'utf8') === KEY, 'chiave di cifratura copiata nel backup');
  check(fs.existsSync(path.join(slotDir, 'wattly.db')), 'database copiato nello slot Formato 2');
  const st = (await A.call('GET', '/api/io/backup/status')).body;
  check(st.last?.ok && st.snapshots.length === 2, 'stato del backup');
  const badDirs = [path.join(DATA, 'dentro'), 'copie', ...(process.platform === 'win32' ? [DATA.toUpperCase()] : [])];
  for (const backupDir of badDirs) {
    const r = await A.call('PUT', '/api/settings', { backupDir });
    check(r.status === 400 && r.body.field === 'backupDir', `cartella di backup rifiutata: ${backupDir === 'copie' ? 'percorso non completo' : 'dentro i dati'}`, r.body.error);
  }
  // La cartella la cambia solo il ruolo Amministratore: chi ha gli altri permessi la vede e salva il resto
  const permissions = (await A.call('GET', '/api/roles')).body.permissions.map((p) => p.key);
  const delegated = (await A.call('POST', '/api/roles', { name: 'Tutto tranne il ruolo', permissions })).body.role.id;
  await A.call('POST', '/api/users', { username: 'delegato', fullName: 'PROVA DELEGATO', password: 'Provvisoria1', roleId: delegated });
  const D = session(srv.base, 'SecTest/1.0');
  await D.login('delegato', 'Provvisoria1', 'DelegatoProva2027');
  const settingsNow = async () => (await A.call('GET', '/api/settings')).body.settings;
  for (const [backupDir, label] of [[path.join(os.tmpdir(), 'wattly_altrove'), 'spostata'], ['\\\\altro-pc\\copie', 'su un altro PC'], ['', 'tolta']]) {
    const r = await D.call('PUT', '/api/settings', { backupDir, backupKeep: 9 });
    const now = await settingsNow();
    check(r.status === 403 && r.body.field === 'backupDir' && now.backupDir === BACKUP && now.backupKeep === 2, `cartella delle copie ${label} da chi non è Amministratore: rifiutata, e non si salva niente`, `${r.status} ${JSON.stringify(r.body)}`);
  }
  const kept = await D.call('PUT', '/api/settings', { backupDir: BACKUP, backupKeep: 3, backupHour: 14 });
  check(kept.status === 200 && kept.body.settings.backupDir === BACKUP && kept.body.settings.backupKeep === 3 && kept.body.settings.backupHour === 14, 'con la stessa cartella salva le altre impostazioni, e la cartella la vede', JSON.stringify(kept.body));
  await A.call('PUT', '/api/settings', { backupKeep: 2, backupHour: 13 });
  // Con il solo permesso delle copie: legge e salva le loro impostazioni tranne la cartella, e nessun'altra
  const onlyCopies = (await A.call('POST', '/api/roles', { name: 'Solo copie', permissions: ['backup.manage'] })).body.role.id;
  await A.call('POST', '/api/users', { username: 'copie', fullName: 'PROVA COPIE', password: 'Provvisoria1', roleId: onlyCopies });
  const K = session(srv.base, 'SecTest/1.0');
  await K.login('copie', 'Provvisoria1', 'CopieProva2027');
  const read = (await K.call('GET', '/api/settings')).body.settings;
  const saved = await K.call('PUT', '/api/settings', { backupEnabled: false, backupHour: 15, backupKeep: 4 });
  const after = await settingsNow();
  check(read.backupHour === 13 && read.backupDir === BACKUP && saved.status === 200 && saved.body.settings.backupHour === 15 && !after.backupEnabled && after.backupHour === 15 && after.backupKeep === 4, 'solo permesso delle copie: legge e salva la copia automatica', `${saved.status} ${JSON.stringify(saved.body)}`);
  const others = [await K.call('PUT', '/api/settings', { backupDir: '', backupKeep: 9 }), await K.call('PUT', '/api/settings', { orgName: 'Cambiato', backupKeep: 9 })];
  const still = await settingsNow();
  check(others.map((r) => r.status).join() === '403,403' && others[0].body.field === 'backupDir' && still.backupDir === BACKUP && still.backupKeep === 4 && still.orgName === after.orgName, 'solo permesso delle copie: cartella e altre impostazioni rifiutate, e non si salva niente', JSON.stringify(others.map((r) => r.body)));
  await A.call('PUT', '/api/settings', { backupEnabled: true, backupKeep: 2, backupHour: 13 });

  // Una pagina di un altro programma sullo stesso PC manda anche il cookie di chi è collegato: nessuna modifica, nemmeno senza dati
  const snapshots = () => fs.readdirSync(BACKUP).filter((f) => /^backup_\d{2,3}_\d{4}-\d{2}-\d{2}_\d{6}$/.test(f)).sort().join();
  const [had, page] = [snapshots(), { Origin: 'http://127.0.0.1:9999' }];
  const foreign = [];
  for (const [method, url, body] of [['POST', '/api/io/backup/run'], ['POST', '/api/auth/logout'], ['PUT', '/api/settings', { orgName: 'Cambiato' }], ['DELETE', `/api/clients/${cl.id}`]]) foreign.push((await A.call(method, url, body, page)).status);
  const own = await A.call('PUT', '/api/settings', { backupKeep: 2 }, { Origin: srv.base });
  check(foreign.join() === '403,403,403,403' && snapshots() === had && (await A.call('GET', `/api/clients/${cl.id}`)).status === 200 && own.status === 200, 'modifiche chieste dalla pagina di un altro programma: rifiutate ovunque; dalla propria no', `${foreign} ${own.status}`);

  // Un nuovo file viene copiato nel nuovo slot Formato 2 e la rotazione resta a 2 (il caso file illeggibile è provato in server/test/backup.test.ts)
  const upDir = path.join(DATA, 'uploads', String(cl.id));
  fs.writeFileSync(path.join(upDir, 'z_dopo.txt'), 'x');
  await new Promise((r) => setTimeout(r, 1100));
  const next = (await A.call('POST', '/api/io/backup/run')).body;
  const newestSlot = fs.readdirSync(BACKUP).filter((f) => /^backup_01_\d{4}-\d{2}-\d{2}_\d{6}$/.test(f)).sort()[0];
  check(next.ok && fs.existsSync(path.join(BACKUP, newestSlot, 'uploads', String(cl.id), 'z_dopo.txt')), 'nuovo file copiato nel nuovo slot Formato 2', next.error);
  check(fs.readdirSync(BACKUP).filter((f) => /^backup_\d{2,3}_\d{4}-\d{2}-\d{2}_\d{6}$/.test(f)).length === 2, 'rotazione Formato 2: restano 2 slot');
  const db = await A.call('GET', '/api/io/backup/db');
  check(db.status === 200 && db.body.subarray(0, 15).toString() === 'SQLite format 3', 'copia del database scaricata', db.status);
  // Il server la toglie appena finito l'invio, cioè un attimo dopo che il client ha ricevuto tutto: attesa massima 3 s
  const leftover = () => fs.readdirSync(DATA).some((f) => f.startsWith('wattly_backup_'));
  for (let i = 0; i < 30 && leftover(); i++) await new Promise((r) => setTimeout(r, 100));
  check(!leftover(), 'copia temporanea del database rimossa');

  // Scaricamento interrotto con la copia ancora in uso (in Windows non si può eliminare): si riprova finché si libera
  const run = (sql) => { const d = new DatabaseSync(path.join(DATA, 'wattly.db')); d.exec('PRAGMA busy_timeout = 5000;'); d.exec(sql); d.close(); };
  // Database grande, così l'invio resta a metà finché il client non legge
  run('CREATE TABLE peso_prova (x BLOB); INSERT INTO peso_prova VALUES (zeroblob(48 * 1024 * 1024))');
  const request = http.get(`${srv.base}/api/io/backup/db`, { headers: { Cookie: A.cookie, 'User-Agent': 'SecTest/1.0' } });
  request.on('error', () => {});
  const response = await new Promise((ok) => request.on('response', ok));
  response.on('error', () => {});
  response.pause();
  const copy = () => fs.readdirSync(DATA).find((f) => f.startsWith('wattly_backup_') && f.endsWith('.db'));
  const holder = new DatabaseSync(path.join(DATA, copy()), { readOnly: true });
  holder.prepare('SELECT COUNT(*) FROM peso_prova').get();
  request.destroy();
  await new Promise((r) => setTimeout(r, 1000));
  const held = Boolean(copy());
  holder.close();
  for (let i = 0; i < 300 && copy(); i++) await new Promise((r) => setTimeout(r, 100));
  const alive = await fetch(`${srv.base}/api/health`).then((r) => r.ok, () => false);
  check((process.platform !== 'win32' || held) && !copy() && alive, 'copia in uso dopo lo scaricamento interrotto: eliminata quando si libera, server acceso', `in uso ${held}, rimasta ${copy() || 'nessuna'}, server ${alive}`);
  run('DROP TABLE peso_prova');
  // Impostazioni del backup nascoste agli agenti
  await A.call('POST', '/api/users', { username: 'agentesec', fullName: 'AGENTE SEC', password: 'Provvisoria1' });
  const G = session(srv.base, 'SecTest/1.0');
  await G.login('agentesec', 'Provvisoria1', 'AgenteSec2027');
  const gs = (await G.call('GET', '/api/settings')).body.settings;
  check(gs.backupDir === undefined && gs.orgName === '', 'agente: percorso di backup non visibile');
  check((await G.call('GET', '/api/audit')).status === 403, 'agente: registro negato');

  // Sessioni: nel database solo l'impronta del token, che da sola non fa entrare nessuno
  {
    const file = new DatabaseSync(path.join(DATA, 'wattly.db'));
    file.exec('PRAGMA busy_timeout = 5000;');
    const agentId = file.prepare("SELECT id FROM users WHERE username = 'agentesec'").get().id;
    const rows = () => file.prepare('SELECT token, last_seen_at FROM sessions WHERE user_id = ?').all(agentId);
    const token = G.cookie.split('=')[1];
    const [stored] = rows();
    check(rows().length === 1 && stored.token === crypto.createHash('sha256').update(token).digest('hex'), 'sessione: nel database c\'è solo l\'impronta del token');
    const asked = async (value) => (await fetch(`${srv.base}/api/auth/me`, { headers: { 'User-Agent': 'SecTest/1.0', Cookie: `wattly_session=${value}` } })).status;
    check(await asked(stored.token) === 401 && await asked(token) === 200, 'sessione: il valore letto nel database non fa entrare, il cookie sì');
    const past = new Date(Date.now() - 5 * 60_000).toISOString();
    file.prepare('UPDATE sessions SET last_seen_at = ? WHERE user_id = ?').run(past, agentId);
    check(await asked(token) === 200 && rows()[0].last_seen_at > past, 'sessione: l\'ultimo uso si aggiorna');
    // Scaduta, ferma da più di due ore o usata da un altro browser: non vale più. Le ultime due si tolgono anche dal database
    const other = async (change, ua = 'SecTest/1.0') => {
      const S = session(srv.base, 'SecTest/1.0');
      await S.login('agentesec', 'AgenteSec2027');
      const value = S.cookie.split('=')[1], hash = crypto.createHash('sha256').update(value).digest('hex');
      if (change) file.prepare(`UPDATE sessions SET ${change} = ? WHERE token = ?`).run(new Date(Date.now() - 3 * 3_600_000).toISOString(), hash);
      const { status } = await fetch(`${srv.base}/api/auth/me`, { headers: { 'User-Agent': ua, Cookie: `wattly_session=${value}` } });
      const left = rows().some((x) => x.token === hash);
      file.prepare('DELETE FROM sessions WHERE token = ?').run(hash);
      return `${status} ${left}`;
    };
    const ends = [await other(null), await other('expires_at'), await other('last_seen_at'), await other(null, 'Altro browser')];
    check(ends.join() === '200 true,401 true,401 false,401 false', 'sessione: scaduta, ferma da due ore o da un altro browser non vale', ends.join());
    const G2 = session(srv.base, 'SecTest/1.0');
    await G2.login('agentesec', 'AgenteSec2027');
    await G2.call('POST', '/api/auth/change-password', { currentPassword: 'AgenteSec2027', newPassword: 'AgenteSec2028' });
    check(await asked(token) === 401 && (await G2.call('GET', '/api/auth/me')).status === 200 && rows().length === 1, 'cambio password: si chiudono le altre sessioni, non la propria');
    // Uno script può mandare il codice della sessione in Authorization invece che nel cookie: l'uscita vale lo stesso
    const G3 = session(srv.base, 'SecTest/1.0');
    await G3.login('agentesec', 'AgenteSec2028');
    await fetch(`${srv.base}/api/auth/logout`, { method: 'POST', headers: { 'User-Agent': 'SecTest/1.0', Authorization: `Bearer ${G3.cookie.split('=')[1]}` } });
    check((await G3.call('GET', '/api/auth/me')).status === 401 && (await G2.call('GET', '/api/auth/me')).status === 200, 'uscita con Authorization: si chiude quella sessione, non le altre');
    await G2.call('POST', '/api/auth/logout');
    check(rows().length === 0, 'uscita: la sessione si toglie dal database');
    file.close();
  }

  // Tentativi di indovinare una password: un conto solo per la persona, comunque scriva chi è, senza dire quali nomi esistono
  {
    await A.call('POST', '/api/users', { username: 'duenomi', email: 'due.nomi@example.com', fullName: 'DUE NOMI', password: 'Provvisoria1' });
    const attempt = async (login, password) => { const r = await session(srv.base, 'SecTest/1.0').call('POST', '/api/auth/login', { login, password }); return `${r.status} ${r.body.error ?? ''}`; };
    // Chi sbaglia e poi entra riparte da zero, con tutti e due i nomi
    const reset = [];
    for (const login of ['due.nomi@example.com', 'duenomi']) { for (let i = 0; i < 4; i++) await attempt(login === 'duenomi' ? 'due.nomi@example.com' : 'DueNomi', 'sbagliata'); reset.push((await attempt(login, 'Provvisoria1')).slice(0, 3)); }
    check(reset.join() === '200,200', 'quattro errori e poi quella giusta: si entra, e il conto riparte', reset.join());
    const guess = async (username, email) => {
      const said = [];
      for (const login of [username, username, username, email, email]) said.push(await attempt(login, 'sbagliata'));
      for (const login of [username, email, username, email]) said.push(await attempt(login, 'Provvisoria1'));
      for (let i = 0; i < 2; i++) said.push(await attempt(email, 'sbagliata'));
      return said;
    };
    const real = await guess('duenomi', 'due.nomi@example.com');
    const invented = await guess('nessuno', 'nessuno@example.com');
    check(!real.some((x) => x.startsWith('200')) && real.at(-1).startsWith('429'), 'tre errori con il nome utente e due con l\'email: la sesta non entra, nemmeno con la password giusta', real.join(' | '));
    check(JSON.stringify(real) === JSON.stringify(invented), 'le risposte sono le stesse di una persona che non esiste', invented.join(' | '));
    check((await attempt('admin', 'AdminProva2027')).startsWith('200'), 'gli altri, dallo stesso indirizzo, entrano');
    // Da una sessione lasciata aperta: il cambio della password non è un modo per provarle tutte
    await A.call('POST', '/api/users', { username: 'cambiapassword', fullName: 'CAMBIA PASSWORD', password: 'Provvisoria1' });
    const S = session(srv.base, 'SecTest/1.0');
    await S.login('cambiapassword', 'Provvisoria1');
    const change = async (currentPassword) => (await S.call('POST', '/api/auth/change-password', { currentPassword, newPassword: 'CambiataProva2027' })).status;
    const changes = [];
    for (let i = 0; i < 5; i++) changes.push(await change('sbagliata'));
    changes.push(await change('Provvisoria1'));
    check(changes.join() === '400,400,400,400,400,429' && (await attempt('cambiapassword', 'Provvisoria1')).startsWith('429'), 'cambio password: dopo cinque password attuali sbagliate ci si ferma, anche per l\'accesso', changes.join());
  }
} catch (e) {
  c.fail();
  console.error(e);
} finally {
  srv.stop();
  await removeData(DATA, BACKUP, PRIVATE);
}
console.log(c.ok ? 'SICUREZZA E2E: TUTTO OK' : 'SICUREZZA E2E: ERRORI');
process.exitCode = c.ok ? 0 : 1;
