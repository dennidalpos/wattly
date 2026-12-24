// HEIC photos: conversion in a separate process with a time limit, one at a time.
// Temporary data folder, made-up photos.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
// @ts-expect-error plain JavaScript shared with the end-to-end tests
import { fakeHeic } from '../../tests/heic.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_heic_'));
process.env.APP_DATA_DIR = path.join(dir, 'data'); // before the server modules, which open the database
const { sqlite } = await import('../src/db/connection.js');
const { heicPreview } = await import('../src/services/files/heic-preview.js');
after(() => {
  sqlite.close();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

const photo = path.join(dir, 'foto.heic');
fs.writeFileSync(photo, fakeHeic());
const isJpeg = (b: Buffer) => b.subarray(0, 3).toString('hex') === 'ffd8ff';

test('conversione troppo lunga: interrotta con un messaggio, la successiva riesce', async () => {
  await assert.rejects(heicPreview(photo, { timeout: 1 }), { status: 504 });
  assert.ok(isJpeg(await heicPreview(photo)));
});

test('più anteprime insieme: una alla volta, oltre dieci in attesa si rifiuta', async () => {
  const all = await Promise.allSettled(Array.from({ length: 13 }, () => heicPreview(photo)));
  const refused = all.filter((r) => r.status === 'rejected');
  assert.equal(all.length - refused.length, 11);
  assert.ok(refused.every((r) => r.reason.status === 503));
});

test('anteprima abbandonata: la conversione si ferma e la coda prosegue', async () => {
  const left = new AbortController();
  const first = heicPreview(photo, { signal: left.signal });
  const second = heicPreview(photo);
  left.abort();
  await assert.rejects(first, { name: 'AbortError' });
  assert.ok(isJpeg(await second));
});

test('chi abbandona mentre aspetta libera subito il posto in coda', async () => {
  const running = heicPreview(photo);
  await new Promise((r) => { setTimeout(r, 20); });
  const left = new AbortController();
  const gone = Array.from({ length: 10 }, () => heicPreview(photo, { signal: left.signal }));
  const refused = Promise.allSettled(gone);
  await new Promise((r) => { setTimeout(r, 20); });
  left.abort();
  // Asked while the first photo is still being converted: before, these were refused with 503
  const next = await Promise.all([running, ...Array.from({ length: 10 }, () => heicPreview(photo))]);
  assert.ok((await refused).every((r) => r.status === 'rejected' && r.reason.name === 'AbortError'));
  assert.ok(next.every(isJpeg));
});

test('foto in memoria: stessa anteprima del file, danneggiata o non HEIC rifiutata', async () => {
  const content = fs.readFileSync(photo);
  assert.deepEqual(await heicPreview(content), await heicPreview(photo));
  const jpeg = await heicPreview(content);
  // The last one is larger than the pipe: the process stops before reading it all
  for (const bad of [Buffer.alloc(0), content.subarray(0, 300), jpeg, Buffer.alloc(5_000_000, 'x')]) await assert.rejects(heicPreview(bad), { status: 422 });
  await assert.rejects(heicPreview(content, { timeout: 1 }), { status: 504 });
  await assert.rejects(heicPreview(Buffer.alloc(25 * 1024 * 1024 + 1)), { status: 413 });
});

test('file oltre il limite di dimensione: rifiutato senza aprirlo', async () => {
  const large = path.join(dir, 'grande.heic');
  fs.writeFileSync(large, '');
  fs.truncateSync(large, 25 * 1024 * 1024 + 1);
  await assert.rejects(heicPreview(large), { status: 413 });
});
