// Riferimenti alle norme: voci complete, collegamenti ufficiali, chiavi usate nell'interfaccia e testi inglesi.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { SOURCES, SOURCES_CHECKED_ON, SOURCE_SUBJECTS, textStatus } from '../../shared/src/sources.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const WEB = path.join(ROOT, 'web', 'src');
const HOSTS = ['normattiva.it', 'arera.it', 'ilportaleofferte.it', 'enasarco.it', 'gazzettaufficiale.it', 'agenziaentrate.gov.it', 'garanteprivacy.it', 'eur-lex.europa.eu'];
const entries = Object.entries(SOURCES);
const day = /^\d{4}-\d{2}-\d{2}$/;

test('ogni voce è completa, con collegamenti https ai soli siti ufficiali', () => {
  assert.match(SOURCES_CHECKED_ON, day);
  for (const [key, s] of entries) {
    assert.match(key, /^[a-z-]+$/);
    assert.ok(s.rule.trim().endsWith('.') && s.subject in SOURCE_SUBJECTS && ['letto', 'da confermare'].includes(s.state) && s.links.length > 0, key);
    assert.equal(new Set(s.links.map((l) => l.act)).size, s.links.length, `${key}: atti ripetuti`);
    for (const l of s.links) {
      const url = new URL(l.url);
      assert.equal(url.protocol, 'https:', `${key}: ${l.url}`);
      assert.ok(HOSTS.some((h) => url.hostname === h || url.hostname === `www.${h}`), `${key}: ${url.hostname}`);
      assert.ok(l.act.trim(), key);
      for (const d of [l.from, l.to]) if (d) assert.match(d, day, key);
    }
    // Un valore che cambia ogni anno dice di quale anno è
    if (s.year) assert.ok(s.rule.includes(String(s.year)), `${key}: l'anno ${s.year} non è nella frase`);
  }
});

test('le chiavi non si ripetono', () => {
  // In un oggetto un doppione sparirebbe in silenzio: si contano le voci scritte
  const src = fs.readFileSync(path.join(ROOT, 'shared', 'src', 'sources.ts'), 'utf8');
  assert.equal(src.match(/^ {4}rule: /gm)?.length, entries.length);
});

test('ogni chiave usata nell\'interfaccia esiste', () => {
  const used: string[] = [];
  for (const file of fs.readdirSync(WEB, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.tsx'))) {
    for (const m of fs.readFileSync(path.join(WEB, file), 'utf8').matchAll(/<SourceLink\s+entry="([^"]+)"/g)) used.push(m[1]);
  }
  assert.ok(used.includes('ripensamento') && used.includes('preavviso-rinnovo'), used.join());
  assert.deepEqual(used.filter((k) => !(k in SOURCES)), []);
});

test('frasi e argomenti hanno l\'inglese', () => {
  const en = JSON.parse(fs.readFileSync(path.join(WEB, 'i18n', 'en.json'), 'utf8')) as Record<string, string>;
  assert.deepEqual([...Object.values(SOURCE_SUBJECTS), ...entries.map(([, s]) => s.rule)].filter((t) => !en[t]), []);
});

test('tra il vecchio e il nuovo atto vale quello della data', () => {
  const [old, next] = SOURCES['ritenuta-provvigioni'].links;
  assert.deepEqual([textStatus(old, '2026-12-31'), textStatus(next, '2026-12-31')], ['in vigore', 'non ancora in vigore']);
  assert.deepEqual([textStatus(old, '2027-01-01'), textStatus(next, '2027-01-01')], ['non più in vigore', 'in vigore']);
  assert.equal(textStatus(SOURCES.ripensamento.links[0], '2027-01-01'), null);
});
