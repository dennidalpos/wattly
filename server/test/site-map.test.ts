// Mappa del sito: ogni collegamento scritto nelle pagine, nelle email e nella migrazione porta a un indirizzo dell'elenco web/src/lib/site-map.tsx.
// Si leggono i sorgenti: nessun file del server viene eseguito.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { PAGES, PARTS } from '../../tests/helpers.mjs';
import { HOLE, readLiteral } from './source-text.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (...file: string[]) => fs.readFileSync(path.join(ROOT, ...file), 'utf8');
const sources = (dir: string): string[] => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) =>
  e.name === 'private' ? [] : e.isDirectory() ? sources(`${dir}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${dir}/${e.name}`] : []);

const map = read('web', 'src', 'lib', 'site-map.tsx');
/** Indirizzi dell'elenco; quelli con `:` sono schede (un cliente, un'agenzia). */
const addresses = [...new Set([...map.matchAll(/\bto: '([^']+)'/g)].map((m) => m[1]))];
const fixed = addresses.filter((a) => !a.includes(':'));
/** Parti di una pagina con un indirizzo loro: i riquadri di Impostazioni (`#nome`) e le pagine divise in due. */
const links = [...map.matchAll(/\blink: '([^']+)'/g)].map((m) => m[1]);
/** Indirizzi fino alla 1.6.0: chi li ha salvati arriva alla pagina che li ha sostituiti. */
const moved = [...map.matchAll(/from: '([^']+)', into: '([^']+)'/g)].map((m) => ({ from: m[1], into: m[2] }));
/** Indirizzi senza una pagina loro: aprono la prima che l'utente può vedere. */
const OPEN_FIRST = ['/impostazioni'];
const CLIENT_TABS = [...read('web', 'src', 'pages', 'clients', 'ClientDetailPage.tsx').match(/const TABS = \[(.*?)\]/)![1].matchAll(/'([a-z]+)'/g)].map((m) => m[1]);
const AGENCY_TABS = [...read('web', 'src', 'pages', 'affiliations', 'AffiliationPage.tsx').matchAll(/to: `\$\{base\}\/([a-z]+)`/g)].map((m) => m[1]);
const CARDS = [`/clienti/${HOLE}`, `/fornitori/agenzie/${HOLE}`].map((card, i) => ({ card, tabs: [...(i ? AGENCY_TABS : CLIENT_TABS), HOLE] }));

/** Vero se l'indirizzo è di una pagina, senza guardare i filtri; se nomina un riquadro (`#nome`, `#nome/voce`) c'è anche quello. */
function exists(link: string): boolean {
  const address = link.replace(/[?#].*$/s, '');
  const part = link.match(/#([^/]*)/)?.[1];
  if (part && !links.includes(`${address}#${part}`)) return false;
  return fixed.includes(address) || OPEN_FIRST.includes(address) || CARDS.some(({ card, tabs }) => address === card || tabs.some((t) => address === `${card}/${t}`));
}
/**
 * Testi del codice che cominciano con `/`, commenti esclusi. Una parte variabile senza `/` prima aggiunge solo filtri o un pezzo di
 * indirizzo scritto dentro la variabile stessa (`/clienti/${id}${… ? '/utenze' : ''}`): quel pezzo si legge dopo l'indirizzo che lo contiene.
 */
function literals(src: string) {
  let outer = { text: '', end: 0 };
  return [...src.matchAll(/['"`](?=\/)/g)].flatMap((m) => {
    if (/^\s*(\*|\/[/*])/.test(src.slice(src.lastIndexOf('\n', m.index) + 1, m.index))) return [];
    const { text: raw, end } = readLiteral(src, m.index);
    const own = raw.replace(/\/:[a-z]+/g, `/${HOLE}`).replace(/\/\*$/, '').replace(new RegExp(`([^/])${HOLE}[^#]*`, 'gs'), '$1');
    const text = m.index < outer.end ? outer.text + own : own;
    if (m.index >= outer.end) outer = { text, end };
    return [{ text, line: src.slice(0, m.index).split('\n').length }];
  });
}

/** Prime parti degli indirizzi di Wattly, anche di quelli fino alla 1.5: nel server ci sono anche percorsi di file e delle API. */
const ROOTS = new RegExp(`^/(${[...new Set([...fixed.map((a) => a.split('/')[1]).filter(Boolean), 'affiliazioni', 'da-sanare', 'mandati', 'mappa', 'strumenti'])].join('|')})(?![\\w-])`);

test('elenco: gli indirizzi della mappa del sito, senza doppioni', () => {
  assert.ok(fixed.length > 22, `indirizzi trovati: ${fixed.length}`);
  assert.deepEqual(CLIENT_TABS, ['anagrafica', 'utenze', 'pratiche', 'allegati', 'cronologia']);
  assert.deepEqual(AGENCY_TABS, ['accesso', 'provvigioni', 'regole', 'documenti']);
  const chosen = ['/', '/clienti', '/clienti/mappa', '/clienti/da-sistemare', '/pratiche', '/pratiche/scadenze', '/pratiche/verifica', '/pratiche/moduli', '/provvigioni', '/provvigioni/compensi', '/provvigioni/piani',
    '/offerte', '/fornitori', '/fornitori/agenzie', '/fornitori/mandati', '/portali/pratiche', '/portali/accessi',
    ...['profilo', 'azienda', 'utenti', 'dati', 'moduli', 'informazioni'].map((p) => `/impostazioni/${p}`)];
  assert.deepEqual(chosen.filter((a) => !fixed.includes(a)), []);
  assert.deepEqual(['/affiliazioni', '/da-sanare', '/mappa', '/pratiche/contratti', ...moved.map((m) => m.from), '/mandati/portali', '/strumenti/importa', '/fornitori/regole', '/fornitori/agenzie/cifre', '/impostazioni/profilo/preferenze', '/impostazioni/azienda/modelli', '/impostazioni/azienda/avvisi',
    '/impostazioni/utenti/ruoli', '/impostazioni/utenti/passaggio?da=1', ...['copie', 'importa', 'stati', 'esporta', 'registro'].map((p) => `/impostazioni/dati/${p}`), '/impostazioni/informazioni/riferimenti#ripensamento',
    '/impostazioni/dati#stati', '/impostazioni/dati#esporta', '/impostazioni/dati#importa', '/impostazioni/dati#sparito'].filter(exists), [], 'gli indirizzi vecchi non ci sono');
});

test('indirizzi spostati: portano a una pagina dell\'elenco', () => {
  assert.equal(moved.length, 5);
  assert.deepEqual(moved.filter((m) => !fixed.includes(m.into) || fixed.includes(m.from)), []);
});

test('parti di una pagina, trovate dalla ricerca: il collegamento porta a una pagina dell\'elenco', () => {
  assert.ok(links.length >= 17, `parti: ${links.join()}`);
  assert.deepEqual(links.filter((a) => !exists(a)), []);
  assert.equal(new Set(links).size, links.length, 'parti senza doppioni');
});

test('le prove nel browser aprono ogni pagina dell\'elenco', () => {
  // Primi passi ha le sue prove (ui_e2e, first_steps_e2e)
  assert.deepEqual([...PAGES].sort(), fixed.filter((a) => a !== '/primi-passi').sort());
  assert.deepEqual(links.filter((a) => a.startsWith('/impostazioni/') && !PARTS.includes(a)), [], 'riquadri di Impostazioni');
});

test('ogni collegamento delle pagine porta a un indirizzo dell\'elenco', () => {
  const lost: string[] = [];
  let found = 0;
  for (const file of sources('web/src')) {
    if (file.endsWith('/site-map.tsx')) continue;
    for (const { text, line } of literals(read(file))) {
      // Richieste al server e file dell'interfaccia
      if (/^\/(api|favicon)/.test(text) || !/^\/([a-z]|$)/.test(text)) continue;
      found++;
      if (!exists(text)) lost.push(`${file}:${line} ${text}`);
    }
  }
  assert.ok(found > 120, `collegamenti trovati: ${found}`);
  assert.deepEqual(lost, []);
});

test('ogni collegamento scritto dal server, email comprese, porta a un indirizzo dell\'elenco', () => {
  const found: string[] = [];
  const lost: string[] = [];
  for (const file of [...sources('server/src'), ...sources('shared/src')]) {
    for (const { text, line } of literals(read(file))) {
      if (!ROOTS.test(text) || file.endsWith('/versions.ts')) continue;
      found.push(`${file} ${text}`);
      if (!exists(text)) lost.push(`${file}:${line} ${text}`);
    }
  }
  assert.ok(found.filter((f) => f.startsWith('server/src/services/system/reminders.ts')).length >= 5, `collegamenti delle email: ${found.join(', ')}`);
  assert.deepEqual(lost, []);
});

test('pagina iniziale salvata: la migrazione 26 la porta a un indirizzo dell\'elenco, e quelle non toccate ci sono ancora', () => {
  const moves = [...read('server', 'src', 'db', 'versions.ts').matchAll(/\['(\/[^']+)', '(\/[^']+)'\]/g)];
  // La migrazione resta com'era: un indirizzo spostato dopo lo segue l'interfaccia
  const lives = (a: string) => fixed.includes(moved.find((m) => m.from === a)?.into ?? a);
  assert.ok(moves.length >= 6, `spostamenti: ${moves.length}`);
  assert.deepEqual(moves.filter((m) => !lives(m[2]) || fixed.includes(m[1])).map((m) => m[0]), []);
  // Le scelte offerte fino alla 1.5
  const before = ['/', '/clienti', '/affiliazioni', '/da-sanare', '/pratiche/portale', '/pratiche/scadenze', '/pratiche/contratti', '/pratiche/riepilogo', '/provvigioni/importi', '/offerte/modulistica'];
  assert.deepEqual(before.filter((a) => !lives(a) && !moves.some((m) => m[1] === a)), []);
});
