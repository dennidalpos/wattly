// Nome dei file scaricati: quello indicato dal server, anche con un «%».
import assert from 'node:assert/strict';
import test from 'node:test';
import { fileNameFrom } from '../../web/src/lib/download-name.js';

test('il nome semplice è già decodificato: un «%» non è un codice', () => {
  assert.equal(fileNameFrom('attachment; filename="Sconto 50%.pdf"'), 'Sconto 50%.pdf');
  assert.equal(fileNameFrom('attachment; filename=elenco.csv'), 'elenco.csv');
});

test('il nome completo viene prima di quello semplificato; se è codificato male resta l\'altro', () => {
  assert.equal(fileNameFrom("attachment; filename=\"Attivit?.pdf\"; filename*=UTF-8''Attivit%C3%A0.pdf"), 'Attività.pdf');
  assert.equal(fileNameFrom("attachment; filename=\"prova.pdf\"; filename*=UTF-8''prova%ZZ.pdf"), 'prova.pdf');
  assert.equal(fileNameFrom('inline'), null);
});
