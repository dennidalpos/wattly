// Schermate di accesso: ognuna si disegna, si muove, resta leggibile e ferma con «riduci movimento»; il PC ricorda la scelta dell'ultimo utente.
// Solo dati inventati e cartella temporanea. Uso: node tests/login_scenes_e2e.mjs
import { openBrowser } from './browser.mjs';
import { adminSession, checker, removeData, startServer, tempDataDir } from './helpers.mjs';

process.removeAllListeners('warning');
const PASSWORD = 'AdminProva2027';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DATA = tempDataDir('wattly_scenes_');
const srv = startServer(DATA, 3476);
const c = checker();
const { check } = c;
let browser;
/** Somma dei punti disegnati, per capire se il fotogramma cambia. */
const SUM = "(() => { const c = document.querySelector('canvas'); if (!c?.width) return 0; const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let s = 0; for (let i = 0; i < d.length; i += 16) s = (s * 31 + d[i] + d[i + 3] * 7) % 1e9; return s; })()";
/** Contrasto peggiore dei testi del riquadro sul punto più chiaro della scena dietro al vetro, senza contare la sfocatura (che aiuta). */
const CONTRAST = `(() => {
  const c = document.querySelector('canvas');
  const box = document.querySelector('form').parentElement;
  const px = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgba = (color) => { px.clearRect(0, 0, 1, 1); px.fillStyle = color; px.fillRect(0, 0, 1, 1); return [...px.getImageData(0, 0, 1, 1).data]; };
  const lum = (r, g, b) => { const f = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const page = rgba(getComputedStyle(box.parentElement).backgroundColor);
  const glass = rgba(getComputedStyle(box).backgroundColor);
  const ga = glass[3] / 255, k = c.width / c.clientWidth, r = box.getBoundingClientRect();
  const d = c.getContext('2d').getImageData(r.x * k, r.y * k, r.width * k, r.height * k).data;
  const all = [];
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3] / 255;
    const over = [0, 1, 2].map((n) => glass[n] * ga + (d[i + n] * a + page[n] * (1 - a)) * (1 - ga));
    all.push(lum(...over));
  }
  all.sort((x, y) => x - y);
  const back = all[Math.floor(all.length * 0.995)];
  let worst = [99, ''];
  for (const el of box.querySelectorAll('h1, p, span, label')) {
    if (!el.textContent.trim() || el.closest('button, select')) continue;
    const t = rgba(getComputedStyle(el).color);
    const ratio = (lum(t[0], t[1], t[2]) + 0.05) / (back + 0.05);
    if (ratio < worst[0]) worst = [ratio, el.textContent.trim().slice(0, 30)];
  }
  return [Math.round(worst[0] * 10) / 10, worst[1]];
})()`;
try {
  await srv.ready();
  const A = await adminSession(srv.base);
  browser = await openBrowser();
  const p = await browser.newPage({ width: 1920, height: 1080 });
  const motion = (value) => p.cmd('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value }] });
  const remember = (choice, still = false) => p.eval(`localStorage.setItem('ui.loginScene', '${JSON.stringify({ choice, still })}'); true`);
  const scene = () => p.eval("document.querySelector('canvas').dataset.scene");
  await motion('no-preference');
  await p.goto(srv.base);
  check(await scene() === 'grid', 'senza una scelta c\'è la rete elettrica');
  for (const name of ['grid', 'waves', 'wind', 'solar', 'plasma', 'city']) {
    await remember(name);
    await p.goto(srv.base);
    await p.until(`document.querySelector('canvas')?.dataset.scene === '${name}' && ${SUM}`, `${name} disegnata`);
    await p.cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 240, y: 520 });
    const one = await p.eval(SUM);
    await sleep(500);
    const two = await p.eval(SUM);
    let worst = [99, ''];
    for (let i = 0; i < 3; i++) { const now = await p.eval(CONTRAST); if (now[0] < worst[0]) worst = now; await sleep(350); }
    const cost = await p.eval("new Promise((ok) => { let n = 0; const from = performance.now(); const f = () => { if (++n === 30) ok(Math.round((performance.now() - from) / 30)); else requestAnimationFrame(f); }; requestAnimationFrame(f); })");
    check(one !== two && worst[0] >= 4.5, `${name}: si muove e i testi si leggono`, `contrasto ${worst.join(' ')}, ${cost} ms a fotogramma`);
    if (process.env.SCREENSHOTS) await p.screenshot(`${process.env.SCREENSHOTS}/scena-${name}.png`);
  }
  await motion('reduce');
  for (const name of ['grid', 'waves', 'wind', 'solar', 'plasma', 'city']) {
    await remember(name);
    await p.goto(srv.base);
    await p.until(SUM, 'disegnata');
    const one = await p.eval(SUM);
    await sleep(300);
    if (one !== await p.eval(SUM)) check(false, `${name}: ferma con «riduci movimento»`);
  }
  check(true, 'con «riduci movimento» del sistema sono disegnate e ferme');
  await motion('no-preference');
  await remember('city', true);
  await p.goto(srv.base);
  await p.until(SUM, 'disegnata');
  const calm = await p.eval(SUM);
  await sleep(300);
  check(calm === await p.eval(SUM), 'ferme anche con «Meno animazioni» di Wattly');
  await remember('rotate');
  const seen = [];
  for (let i = 0; i < 4; i++) { await p.goto(srv.base); seen.push(await scene()); }
  check(seen.every((s, i) => !i || s !== seen[i - 1]), 'a rotazione cambia a ogni apertura', seen.join());
  await p.eval("localStorage.setItem('ui.loginScene', '{\"choice\":\"<img>\"'); true");
  await p.goto(srv.base);
  check(await scene() === 'grid', 'una scelta rovinata vale la rete');

  // Scelta in Aspetto, salvata per l'utente e ricordata dal PC
  await p.signIn(srv.base, 'admin', PASSWORD);
  await p.goto(`${srv.base}/impostazioni/profilo#preferenze`);
  await p.click('button', 'Parco eolico');
  let saved;
  for (let i = 0; i < 20 && !JSON.stringify(saved ?? '').includes('"wind"'); i++) { await sleep(200); saved = (await A.call('GET', '/api/preferences')).body; }
  check(JSON.stringify(saved).includes('"wind"'), 'la scelta è dell\'utente', JSON.stringify(saved).slice(0, 120));
  check(!(await p.eval('__t.lowContrast()')).length, 'scelta leggibile');
  const previews = await p.eval("[...document.querySelectorAll('fieldset canvas')].map((c) => { const r = c.getBoundingClientRect(), b = c.parentElement.parentElement.getBoundingClientRect(); return r.width > 40 && b.height > 30 && c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some((v) => v > 0); })");
  check(previews.length === 12 && previews.every(Boolean), 'ogni scelta ha la sua anteprima disegnata', previews.join());
  await p.eval("[...document.querySelectorAll('legend')].find((l) => l.textContent === 'Schermata di accesso').scrollIntoView({ block: 'center' }); true");
  await sleep(300);
  if (process.env.SCREENSHOTS) await p.screenshot(`${process.env.SCREENSHOTS}/scene-scelta.png`);
  await p.eval("fetch('/api/auth/logout', { method: 'POST' }).then(() => true)");
  await p.goto(srv.base);
  await p.until("!!__t.field('Utente o email')", 'accesso');
  check(await scene() === 'wind', 'dopo l\'uscita questo PC mostra quella dell\'ultimo utente', await scene());
  const m = await browser.newPage({ width: 390, height: 780, mobile: true });
  await m.goto(srv.base);
  await m.eval("localStorage.setItem('ui.loginScene', '{\"choice\":\"solar\"}'); true");
  await m.goto(srv.base);
  await m.until(SUM, 'telefono');
  check(await m.eval('document.documentElement.scrollWidth <= innerWidth'), 'telefono: niente scorrimento di lato');
  if (process.env.SCREENSHOTS) await m.screenshot(`${process.env.SCREENSHOTS}/scena-telefono.png`);
  check(p.errors.length + m.errors.length === 0, 'nessun errore JavaScript', [...p.errors, ...m.errors].join(' | '));
} catch (e) {
  check(false, 'prova interrotta', e.stack);
} finally {
  await browser?.close();
  srv.stop();
  await removeData(DATA);
}
console.log(c.ok ? 'SCHERMATE E2E: TUTTO OK' : 'SCHERMATE E2E: ERRORI');
process.exitCode = c.ok ? 0 : 1;
