// Verifica automatica di coerenza visiva e contrasto WCAG 2.1 sui 3 temi × 5 colori principali (15 combinazioni),
// più token semantici informativi fissi, campioni colore e scelte salvate di opzioni che non ci sono più.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { fromOld, OLD_ACCENTS, OLD_LOOK_KEYS, OLD_THEMES } from '../../web/src/lib/look-legacy.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const themeCss = fs.readFileSync(path.join(ROOT, 'web', 'src', 'theme-prefs.css'), 'utf8');
const indexCss = fs.readFileSync(path.join(ROOT, 'web', 'src', 'index.css'), 'utf8');
const uiPrefsSrc = fs.readFileSync(path.join(ROOT, 'web', 'src', 'lib', 'ui-prefs.ts'), 'utf8');
const feedbackSrc = fs.readFileSync(path.join(ROOT, 'web', 'src', 'components', 'ui', 'Feedback.tsx'), 'utf8');
const toastSrc = fs.readFileSync(path.join(ROOT, 'web', 'src', 'components', 'ui', 'Toast.tsx'), 'utf8');
const statusBadgeSrc = fs.readFileSync(path.join(ROOT, 'web', 'src', 'components', 'records', 'StatusBadge.tsx'), 'utf8');

const ACCENTS = ['sky', 'emerald', 'violet', 'orange', 'slate'] as const;
const THEMES = ['light', 'dark', 'contrast'] as const;

type Lab = [number, number, number];

function oklchToOklab(L: number, C: number, hDeg: number): Lab {
  const h = (hDeg * Math.PI) / 180;
  return [L, C * Math.cos(h), C * Math.sin(h)];
}

function oklabToLinearSrgb([L, a, b]: Lab): [number, number, number] {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
  const l = l_ ** 3;
  const m = m_ ** 3;
  const s = s_ ** 3;
  const r = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const bl = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;
  return [Math.max(0, Math.min(1, r)), Math.max(0, Math.min(1, g)), Math.max(0, Math.min(1, bl))];
}

function hexToOklab(hex: string): Lab {
  const clean = hex.slice(1);
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const n = parseInt(full, 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s
  ];
}

function luminance(lab: Lab): number {
  const [r, g, b] = oklabToLinearSrgb(lab);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: Lab, b: Lab): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function parseBlockVars(css: string, selector: string): Record<string, string> {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`, 'g');
  const vars: Record<string, string> = {};
  for (const m of css.matchAll(re)) {
    for (const d of m[1].matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
      vars[d[1]] = d[2].trim();
    }
  }
  return vars;
}

function splitTopLevelArgs(s: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '(') depth++;
    else if (s[i] === ')') depth--;
    else if (s[i] === ',' && depth === 0) {
      parts.push(s.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(s.slice(start).trim());
  return parts;
}

function resolveColor(expr: string, vars: Record<string, string>, depth = 0): Lab {
  assert.ok(depth < 12, `Ricorsione eccessiva risolvendo ${expr}`);
  const t = expr.trim();
  if (t.startsWith('#')) return hexToOklab(t);
  const oklch = /^oklch\(\s*([\d.]+)%\s+([\d.]+)\s+([\d.]+)\s*\)$/.exec(t);
  if (oklch) return oklchToOklab(parseFloat(oklch[1]) / 100, parseFloat(oklch[2]), parseFloat(oklch[3]));
  const v = /^var\(\s*(--[a-z0-9-]+)\s*\)$/.exec(t);
  if (v) {
    const val = vars[v[1]];
    assert.ok(val, `Variabile CSS mancante: ${v[1]}`);
    return resolveColor(val, vars, depth + 1);
  }
  const mix = /^color-mix\(\s*in\s+oklab\s*,\s*(.+)\)$/.exec(t);
  if (mix) {
    const args = splitTopLevelArgs(mix[1]);
    assert.equal(args.length, 2, `color-mix non supportato: ${t}`);
    const pct = /\s+([\d.]+)%$/.exec(args[1]);
    const p2 = pct ? parseFloat(pct[1]) / 100 : 0.5;
    const rhs = pct ? args[1].slice(0, pct.index).trim() : args[1];
    const c1 = resolveColor(args[0], vars, depth + 1);
    const c2 = resolveColor(rhs, vars, depth + 1);
    const p1 = 1 - p2;
    return [c1[0] * p1 + c2[0] * p2, c1[1] * p1 + c2[1] * p2, c1[2] * p1 + c2[2] * p2];
  }
  throw new Error(`Espressione colore CSS non riconosciuta: ${t}`);
}

const WHITE: Lab = [1, 0, 0];
const themeRootVars = parseBlockVars(themeCss, ':root');
const defaultTailwindVars: Record<string, string> = {};
for (const shade of ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900', '950']) {
  if (themeRootVars[`--wl-slate-${shade}`]) defaultTailwindVars[`--color-slate-${shade}`] = `var(--wl-slate-${shade})`;
  if (themeRootVars[`--wl-sky-${shade}`]) defaultTailwindVars[`--color-sky-${shade}`] = `var(--wl-sky-${shade})`;
}
const rootVars = {
  ...defaultTailwindVars,
  ...parseBlockVars(indexCss, '@theme'),
  ...themeRootVars,
  '--color-surface': '#ffffff'
};

type ThemeId = (typeof THEMES)[number];

function computeVars(theme: ThemeId, accent: (typeof ACCENTS)[number]): Record<string, string> {
  const vars: Record<string, string> = { ...rootVars };
  if (accent !== 'sky') Object.assign(vars, parseBlockVars(themeCss, `html[data-accent='${accent}']`));
  if (theme === 'contrast') Object.assign(vars, parseBlockVars(themeCss, "html[data-theme='contrast']"));
  if (theme === 'dark') Object.assign(vars, parseBlockVars(themeCss, "html[data-theme='dark']"));
  return vars;
}

test('i 5 colori, e solo quelli, hanno il loro selettore data-accent in theme-prefs.css', () => {
  const selectors = [...themeCss.matchAll(/data-accent='([a-z]+)'/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(selectors)].sort(), ACCENTS.filter((a) => a !== 'sky').sort());
  for (const accent of ACCENTS) {
    if (accent !== 'sky') {
      const block = parseBlockVars(themeCss, `html[data-accent='${accent}']`);
      assert.ok(block['--color-sky-50'], `Manca --color-sky-50 per ${accent}`);
      assert.ok(block['--accent-400'], `Manca --accent-400 per ${accent}`);
      assert.ok(block['--accent-700'], `Manca --accent-700 per ${accent}`);
      assert.ok(block['--accent-950'], `Manca --accent-950 per ${accent}`);
    }
    for (const shade of ['200', '300', '400', '500', '600', '700', '800', '900', '950']) {
      assert.ok(rootVars[`--wl-${accent}-${shade}`], `Manca --wl-${accent}-${shade} in :root`);
    }
  }
});

test('matrice WCAG 2.1: 3 temi × 5 colori (15 combinazioni) rispettano AA, AAA in Alto contrasto e pillole leggibili', () => {
  const failures: string[] = [];

  for (const accent of ACCENTS) {
    for (const theme of ['light', 'contrast'] as const) {
      const v = computeVars(theme, accent);
      const minRatio = theme === 'contrast' ? 7.0 : 4.5;
      const surface = resolveColor(v['--color-surface'], v);
      const head = resolveColor(v['--color-head'], v);
      const page = resolveColor(v['--color-page'], v);
      const sky50 = resolveColor(v['--color-sky-50'], v);
      const sky100 = resolveColor(v['--color-sky-100'], v);
      const brand = resolveColor(v['--color-brand'], v);
      const brandStrong = resolveColor(v['--color-brand-strong'], v);

      const checks: Array<[string, number]> = [
        ['white on bg-brand', contrast(WHITE, brand)],
        ['white on hover:bg-brand-strong', contrast(WHITE, brandStrong)],
        ['text-brand on surface', contrast(brand, surface)],
        ['text-brand on head', contrast(brand, head)],
        ['text-brand on page', contrast(brand, page)],
        ['text-brand-strong on sky-50', contrast(brandStrong, sky50)],
        ['text-brand-strong on sky-100', contrast(brandStrong, sky100)]
      ];
      for (const [label, ratio] of checks) {
        if (ratio < minRatio) failures.push(`${theme}/${accent}: ${label} = ${ratio.toFixed(2)} (< ${minRatio})`);
      }
    }

    for (const theme of ['dark'] as const) {
      const v = computeVars(theme, accent);
      const surface = resolveColor(v['--color-surface'], v);
      const head = resolveColor(v['--color-head'], v);
      const sky50 = resolveColor(v['--color-sky-50'], v);
      const sky100 = resolveColor(v['--color-sky-100'], v);
      const brand = resolveColor(v['--color-brand'], v);
      const brandStrong = resolveColor(v['--color-brand-strong'], v);
      const fill = resolveColor(v['--brand-fill'], v);
      const fillStrong = resolveColor(v['--brand-fill-strong'], v);

      const checks: Array<[string, number, number]> = [
        ['white on brand-fill', contrast(WHITE, fill), 4.5],
        ['white on brand-fill-strong', contrast(WHITE, fillStrong), 4.5],
        ['text-brand on surface', contrast(brand, surface), 4.5],
        ['text-brand on head', contrast(brand, head), 4.5],
        ['text-brand-strong on surface', contrast(brandStrong, surface), 4.5],
        ['text-brand-strong on head', contrast(brandStrong, head), 4.5],
        ['text-brand-strong on sky-50', contrast(brandStrong, sky50), 4.5],
        ['text-brand-strong on sky-100', contrast(brandStrong, sky100), 6.5],
        ['text-brand on sky-100', contrast(brand, sky100), 4.5],
        ['sky-100 vs surface (pill visibility)', contrast(sky100, surface), 1.22]
      ];
      for (const [label, ratio, min] of checks) {
        if (ratio < min) failures.push(`${theme}/${accent}: ${label} = ${ratio.toFixed(2)} (< ${min})`);
      }
    }
  }

  assert.deepEqual(failures, [], `Contrasti insufficienti:\n${failures.join('\n')}`);
});

test('semantica informativa fissa in tutti i temi e usata da Notice, Toast e StatusBadge', () => {
  for (const theme of THEMES) {
    const v = computeVars(theme, 'orange');
    const minRatio = theme === 'contrast' ? 7.0 : 4.5;
    const bg = resolveColor(v['--info-bg'], v);
    const bgStrong = resolveColor(v['--info-bg-strong'], v);
    const text = resolveColor(v['--info-text'], v);
    assert.ok(contrast(text, bg) >= minRatio, `${theme}: --info-text su --info-bg sotto ${minRatio}`);
    assert.ok(contrast(text, bgStrong) >= minRatio, `${theme}: --info-text su --info-bg-strong sotto ${minRatio}`);
    // Indipendenza dal colore principale scelto (orange vs sky devono coincidere per i token informativi)
    const vSky = computeVars(theme, 'sky');
    assert.equal(v['--info-bg'], vSky['--info-bg'], `${theme}: --info-bg dipende dall'accento`);
    assert.equal(v['--info-text'], vSky['--info-text'], `${theme}: --info-text dipende dall'accento`);
  }

  assert.match(feedbackSrc, /info:\s*\{\s*cls:\s*'tone-info-box'/);
  assert.match(toastSrc, /'tone-info-toast'/);
  assert.match(statusBadgeSrc, /DA_FATTURARE:.*'tone-info-badge'/);
  assert.match(statusBadgeSrc, /IN_LAVORAZIONE:.*'tone-info-badge'/);
  assert.match(statusBadgeSrc, /FIRMATO:.*'tone-info-badge'/);
});

test('il tema scuro garantisce leggibilità >= 4.5:1 per slate-600 e rose-600 su surface e head', () => {
  const v = computeVars('dark', 'sky');
  const surface = resolveColor(v['--color-surface'], v);
  const head = resolveColor(v['--color-head'], v);
  for (const token of ['--color-slate-600', '--color-rose-600']) {
    const col = resolveColor(v[token], v);
    assert.ok(contrast(col, surface) >= 4.5, `dark ${token} su surface = ${contrast(col, surface).toFixed(2)}`);
    assert.ok(contrast(col, head) >= 4.5, `dark ${token} su head = ${contrast(col, head).toFixed(2)}`);
  }
});

test('tutti i 5 campioni colore in ui-prefs.ts garantiscono spunta bianca >= 4.5:1', () => {
  const matches = [...uiPrefsSrc.matchAll(/\{\s*value:\s*'([a-z]+)',\s*label:\s*tr\([^)]+\),\s*swatch:\s*'([^']+)'\s*\}/g)];
  assert.deepEqual(matches.map((m) => m[1]), [...ACCENTS], 'Attesi i 5 campioni in ACCENTS');
  for (const [, name, swatch] of matches) {
    const ratio = contrast(WHITE, resolveColor(swatch, rootVars));
    assert.ok(ratio >= 4.5, `Swatch ${name} (${swatch}): contrasto con bianco ${ratio.toFixed(2)} < 4.5`);
  }
});

test('toni semantici, profili modulo, tab inattiva e bordo campo rispettano AA e AAA in tutti i temi', () => {
  for (const col of ['amber', 'rose', 'emerald'] as const) {
    for (const shade of ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900', '950']) {
      if (themeRootVars[`--wl-${col}-${shade}`]) rootVars[`--color-${col}-${shade}`] = `var(--wl-${col}-${shade})`;
    }
  }
  const checks: Array<[string, string, string, boolean?]> = [
    ['amber-900 on amber-50 (warning)', '--color-amber-900', '--color-amber-50'],
    ['amber-800 on amber-100 (badge)', '--color-amber-800', '--color-amber-100'],
    ['amber-700 on amber-50 (icon)', '--color-amber-700', '--color-amber-50'],
    ['rose-800 on rose-50 (error)', '--color-rose-800', '--color-rose-50'],
    ['rose-800 on rose-100 (badge)', '--color-rose-800', '--color-rose-100'],
    ['rose-700 on surface', '--color-rose-700', '--color-surface'],
    ['emerald-900 on emerald-50 (success)', '--color-emerald-900', '--color-emerald-50'],
    ['emerald-800 on emerald-100 (badge)', '--color-emerald-800', '--color-emerald-100'],
    ['emerald-700 on surface', '--color-emerald-700', '--color-surface'],
    ['slate-700 on surface (tab inactive)', '--color-slate-700', '--color-surface'],
    ['muted on surface', '--color-muted', '--color-surface'],
    ['muted on head', '--color-muted', '--color-head'],
    ['field border on surface', '--color-field', '--color-surface', true],
    ['privati on privati-soft', '--color-privati', '--color-privati-soft'],
    ['aziende on aziende-soft', '--color-aziende', '--color-aziende-soft'],
    ['condomini on condomini-soft', '--color-condomini', '--color-condomini-soft']
  ];
  const failures: string[] = [];
  for (const theme of THEMES) {
    const v = computeVars(theme, 'sky');
    for (const [label, fg, bg, isUi] of checks) {
      const minRatio = isUi ? 3.0 : theme === 'contrast' ? 7.0 : 4.5;
      const ratio = contrast(resolveColor(v[fg], v), resolveColor(v[bg], v));
      if (ratio < minRatio) failures.push(`${theme}: ${label} = ${ratio.toFixed(2)} (< ${minRatio})`);
    }
  }
  assert.deepEqual(failures, [], `Contrasti semantici insufficienti:\n${failures.join('\n')}`);
});

test('nessun file TSX usa classi di sfondo/bordo non compatibili con il tema scuro', () => {
  const webSrc = path.join(ROOT, 'web', 'src');
  const forbidden = ['bg-brand-soft', 'bg-teal-50', 'bg-white/90', 'backdrop:bg-slate-900/'];
  const hits: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.tsx')) {
        const text = fs.readFileSync(full, 'utf8');
        for (const tok of forbidden) {
          if (text.includes(tok)) hits.push(`${path.relative(ROOT, full)}: ${tok}`);
        }
      }
    }
  };
  walk(webSrc);
  assert.deepEqual(hits, [], `Classi vietate trovate:\n${hits.join('\n')}`);
});

test('ogni tema e colore che non c\'è più passa a uno che esiste', () => {
  const offered = (name: string) => {
    const list = new RegExp(`export const ${name}[^=]*= \\[([\\s\\S]*?)\\n\\];`).exec(uiPrefsSrc)![1];
    return [...list.matchAll(/value: '([a-z]+)'/g)].map((m) => m[1]);
  };
  assert.deepEqual(offered('THEMES'), [...THEMES, 'system']);
  assert.deepEqual(offered('ACCENTS'), [...ACCENTS]);
  assert.deepEqual(Object.keys(OLD_THEMES).sort(), ['graphite', 'oled', 'warm']);
  assert.deepEqual(Object.keys(OLD_ACCENTS).sort(), ['amber', 'blue', 'cyan', 'fuchsia', 'green', 'indigo', 'purple', 'red', 'rose', 'teal']);
  for (const to of Object.values(OLD_THEMES)) assert.ok(offered('THEMES').includes(to), to);
  for (const to of Object.values(OLD_ACCENTS)) assert.ok(offered('ACCENTS').includes(to), to);
  assert.deepEqual(OLD_LOOK_KEYS, ['ui.corners', 'ui.sidebar', 'ui.font']);
  // Un valore di oggi, o qualunque altra cosa salvata, resta com'è
  for (const v of ['dark', 'slate', 'constructor', undefined, 3]) assert.equal(fromOld(OLD_ACCENTS, v), v);
});

test('theme-boot.js applica gli stessi colori di look-legacy e ignora le opzioni tolte', () => {
  const boot = fs.readFileSync(path.join(ROOT, 'web', 'public', 'theme-boot.js'), 'utf8');
  const run = (saved: Record<string, unknown>) => {
    const attrs: Record<string, string> = {};
    vm.runInNewContext(boot, {
      localStorage: { getItem: () => JSON.stringify(saved) },
      matchMedia: () => ({ matches: true }),
      document: { documentElement: { setAttribute: (k: string, v: string) => { attrs[k] = v; } } }
    });
    return attrs;
  };
  for (const accent of [...ACCENTS, ...Object.keys(OLD_ACCENTS)]) {
    assert.equal(run({ 'data-accent': accent })['data-accent'], fromOld(OLD_ACCENTS, accent), accent);
  }
  assert.deepEqual(run({ 'data-theme': 'dark', 'data-variant': 'oled', 'data-accent': 'fuchsia', 'data-font': 'serif', 'data-sidebar': 'dark', 'data-corners': 'sharp' }),
    { 'data-theme': 'dark', 'data-accent': 'violet' });
  assert.equal(run({ system: true, 'data-theme': 'light' })['data-theme'], 'dark');
});
