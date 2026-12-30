// Menu laterale: quali sezioni e sottovoci si vedono, quali sono aperte e dove ci si trova.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sideMenu, toggleClosed } from '../../web/src/lib/side-menu.js';

const sections = [
  { base: '/', label: 'Oggi', pages: [{ to: '/', label: 'Oggi' }] },
  { base: '/clienti', label: 'Clienti', pages: [{ to: '/clienti', label: 'Elenco' }, { to: '/clienti/mappa', label: 'Mappa', hidden: true }, { to: '/clienti/da-sistemare', label: 'Da sistemare' }] },
  { base: '/pratiche', label: 'Pratiche', pages: [{ to: '/pratiche', label: 'Tutte' }, { to: '/pratiche/portale', label: 'Stato sul portale', hidden: true }] },
  { base: '/nessuna', label: 'Nessuna', pages: [{ to: '/nessuna/a', label: 'A', hidden: true }] },
  { base: '/impostazioni', label: 'Impostazioni', pages: [{ to: '/impostazioni/azienda', label: 'Azienda', hidden: true }, { to: '/impostazioni/profilo', label: 'Profilo' }, { to: '/impostazioni/dati', label: 'Dati' }] }
];
/** Riga per riga: `+` aperta, `-` chiusa; `*` la pagina aperta, `~` la sezione che la contiene. */
const seen = (pathname: string, opts?: Parameters<typeof sideMenu>[2]) => sideMenu(sections, pathname, opts).map((s) =>
  `${{ page: '*', true: '~' }[s.current!] ?? ''}${s.label}${s.entries.length ? `${s.open ? '+' : '-'}(${s.entries.map((e) => `${e.current ? '*' : ''}${e.label}`).join()})` : ''}`).join(' ');

test('menu laterale: all\'inizio ogni sezione con più pagine è aperta, con le sole pagine che l\'utente vede', () => {
  assert.equal(seen('/'), '*Oggi Clienti+(Elenco,Da sistemare) Pratiche Impostazioni+(Profilo,Dati)');
  assert.deepEqual(sideMenu(sections, '/').map((s) => s.to), ['/', '/clienti', '/pratiche', '/impostazioni/profilo'], 'il nome della sezione porta alla prima pagina permessa');
});

test('menu laterale: la pagina aperta è segnata una volta sola', () => {
  assert.equal(seen('/clienti/da-sistemare'), 'Oggi ~Clienti+(Elenco,*Da sistemare) Pratiche Impostazioni+(Profilo,Dati)');
  assert.equal(seen('/clienti/'), seen('/clienti'));
  assert.equal(seen('/clienti/12/utenze'), 'Oggi *Clienti+(Elenco,Da sistemare) Pratiche Impostazioni+(Profilo,Dati)', 'la scheda di un cliente non è una sottovoce');
  assert.match(seen('/clienti-altro'), /^Oggi Clienti/);
  assert.match(seen('/clienti', { closed: ['/clienti'] }), /\*Clienti-\(\*Elenco/, 'chiusa: la segna la sezione');
});

test('menu laterale: chiudere una sezione lascia stare le altre, e una sezione nuova parte aperta', () => {
  const closed = toggleClosed([], '/clienti');
  assert.equal(seen('/', { closed }), '*Oggi Clienti-(Elenco,Da sistemare) Pratiche Impostazioni+(Profilo,Dati)');
  assert.equal(seen('/', { closed: [...closed, '/tolta'] }), seen('/', { closed }));
  assert.deepEqual(toggleClosed(toggleClosed(closed, '/impostazioni'), '/clienti'), ['/impostazioni']);
});

test('menu laterale a icone: solo le sezioni', () => {
  assert.equal(seen('/clienti/da-sistemare', { mini: true }), 'Oggi *Clienti Pratiche Impostazioni');
});
