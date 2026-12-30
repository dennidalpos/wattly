// Menu laterale: quali sezioni e sottovoci si vedono, quali sono aperte e dove ci si trova.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sideMenu, toggleSection } from '../../web/src/lib/side-menu.js';

const sections = [
  { base: '/', label: 'Oggi', pages: [{ to: '/', label: 'Oggi' }] },
  { base: '/clienti', label: 'Clienti', pages: [{ to: '/clienti', label: 'Elenco' }, { to: '/clienti/mappa', label: 'Mappa', hidden: true }, { to: '/clienti/da-sistemare', label: 'Da completare' }] },
  { base: '/pratiche', label: 'Pratiche', pages: [{ to: '/pratiche', label: 'Elenco' }, { to: '/pratiche/scadenze', label: 'Scadenze', hidden: true }] },
  { base: '/nessuna', label: 'Nessuna', pages: [{ to: '/nessuna/a', label: 'A', hidden: true }] },
  { base: '/impostazioni', label: 'Impostazioni', pages: [{ to: '/impostazioni/azienda', label: 'Azienda', hidden: true }, { to: '/impostazioni/profilo', label: 'Profilo' }, { to: '/impostazioni/dati', label: 'Dati' }] }
];
/** Riga per riga: `+` aperta, `-` chiusa; `*` la pagina aperta, `~` la sezione che la contiene. */
const seen = (pathname: string, opts?: Parameters<typeof sideMenu>[2]) => sideMenu(sections, pathname, opts).map((s) =>
  `${{ page: '*', true: '~' }[s.current!] ?? ''}${s.label}${s.entries.length ? `${s.open ? '+' : '-'}(${s.entries.map((e) => `${e.current ? '*' : ''}${e.label}`).join()})` : ''}`).join(' ');

const all = { expanded: true };

test('menu laterale collassato: solo i titoli, e aperta la sezione in cui ci si trova', () => {
  assert.equal(seen('/'), '*Oggi Clienti-(Elenco,Da completare) Pratiche Impostazioni-(Profilo,Dati)');
  assert.equal(seen('/clienti/da-sistemare'), 'Oggi ~Clienti+(Elenco,*Da completare) Pratiche Impostazioni-(Profilo,Dati)');
  assert.equal(seen('/clienti/', undefined), seen('/clienti'));
  assert.equal(seen('/clienti/12/utenze'), 'Oggi *Clienti+(Elenco,Da completare) Pratiche Impostazioni-(Profilo,Dati)', 'la scheda di un cliente non è una sottovoce');
  assert.match(seen('/clienti-altro'), /^Oggi Clienti-/);
  assert.match(seen('/clienti', { folded: '/clienti' }), /\*Clienti-\(\*Elenco/, 'chiusa a mano: la segna la sezione');
  assert.deepEqual(sideMenu(sections, '/').map((s) => s.to), ['/', '/clienti', '/pratiche', '/impostazioni/profilo'], 'il nome della sezione porta alla prima pagina permessa');
});

test('menu laterale espanso: ogni sezione con più pagine è aperta, con le sole pagine che l\'utente vede', () => {
  assert.equal(seen('/', all), '*Oggi Clienti+(Elenco,Da completare) Pratiche Impostazioni+(Profilo,Dati)');
});

test('menu laterale: il pulsante di una sezione lascia stare le altre, in tutti e due i modi', () => {
  const changed = toggleSection([], '/clienti');
  assert.equal(seen('/', { changed }), '*Oggi Clienti+(Elenco,Da completare) Pratiche Impostazioni-(Profilo,Dati)');
  assert.equal(seen('/', { ...all, changed }), '*Oggi Clienti-(Elenco,Da completare) Pratiche Impostazioni+(Profilo,Dati)');
  assert.equal(seen('/', { changed: [...changed, '/tolta'] }), seen('/', { changed }));
  assert.deepEqual(toggleSection(toggleSection(changed, '/impostazioni'), '/clienti'), ['/impostazioni']);
});

test('menu laterale a icone: solo le sezioni', () => {
  assert.equal(seen('/clienti/da-sistemare', { ...all, mini: true }), 'Oggi *Clienti Pratiche Impostazioni');
});
