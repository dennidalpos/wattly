// Verifica E2E delle validazioni autorevoli, degli allegati obbligatori condizionali
// e della classificazione/rinominazione standard dei documenti sensibili.
// Solo dati sintetici e cartella temporanea: il database reale non viene toccato.
// Uso: node tests/validation_docs_e2e.mjs
import { adminSession, checker, fakeBillPdf, localDay, removeData, startServer, tempDataDir } from './helpers.mjs';

process.removeAllListeners('warning');
const {
  cfCheckDigit, cfMismatches, computeCF, computeItalianCin, isExtraEuCitizenship,
  validateCAP, validateCAPForProv, validateCF, validateDateStatus, validateDocNumber,
  validateIBAN, validatePDR, validatePEC, validatePOD, validatePODInfo, validateREA,
  validateRemi, validateVisuraFreshness
} = await import('../shared/src/validators.ts');
const {
  extractCustomSuffix, formatStandardMediaName, isValidMediaCategory,
  sanitizeCustomSuffix, uniqueStandardMediaName
} = await import('../shared/src/media-naming.ts');

const chk = checker();
const { check } = chk;

// 1. Validatori autorevoli offline
check(computeItalianCin('0542811101000000123456') === 'X', 'IBAN CIN italiano ABI = X');
check(validateIBAN('IT60X0542811101000000123456').ok, 'IBAN IT valido passa CIN e MOD-97');
const badCin = validateIBAN('IT60A0542811101000000123456');
check(!badCin.ok && badCin.reason === 'cin', 'IBAN IT con CIN errato rifiutato', JSON.stringify(badCin));
check(!validateIBAN('IT60X0000011101000000123456').ok, 'IBAN con ABI 00000 rifiutato');

const validCf = computeCF('Rossi', 'Mario', 'M', '1980-01-01', 'F205');
check(validateCF(validCf).ok, 'CF valido accettato');
const feb31Base = 'RSSMRA80B31F205';
const feb31 = feb31Base + cfCheckDigit(feb31Base);
check(!validateCF(feb31).ok && validateCF(feb31).reason === 'date', 'CF con 31 febbraio rifiutato');
check(
  cfMismatches(validCf, { cognome: 'Rossi', nome: 'Mario', sesso: 'M', birthDate: '1980-01-01', birthPlace: 'Roma', birthProv: 'RM' }, (b) => (b === 'F205' ? { nome: 'MILANO', prov: 'MI' } : null)).includes('luogoNascita'),
  'cfMismatches rileva luogo di nascita discordante'
);

check(validateCAP('46100') && !validateCAP('00000') && !validateCAP('99999'), 'CAP range postale IT');
check(validateCAPForProv('46100', 'MN') && !validateCAPForProv('20121', 'MN') && validateCAPForProv('12345', 'EE'), 'CAP coerente con provincia (esente EE)');
check(validatePODInfo('IT001E12345678').distributorName === 'e-distribuzione', 'POD prefisso 001 -> e-distribuzione');
check(!validatePOD('IT000E12345678'), 'POD con distributore 000 rifiutato');
check(validatePDR('00881234567890') && !validatePDR('00001234567890'), 'PDR valido e prefisso 0000 rifiutato');
check(validateRemi('34567801') && !validateRemi('00000000') && !validateRemi('123'), 'REMI formato 8 caratteri non zeri');
check(validateREA('MN-123456') && !validateREA('XX-123456') && !validateREA('EE-123'), 'REA con provincia IT valida');
check(validatePEC('azienda@pec.it') && !validatePEC('utente@gmail.com') && !validatePEC('utente@libero.it'), 'PEC esclude domini email ordinari'); // sb-check: ignore
check(validateDocNumber('CI', 'CA12345AA') && validateDocNumber('CI', 'AU1234567') && !validateDocNumber('CI', 'AB'), 'Numero documento CI/CIE');
check(validateDateStatus(localDay(-10), { today: localDay(), notExpired: true }).reason === 'expired', 'Data documento scaduto rilevata');
check(validateVisuraFreshness(localDay(-250), localDay()).reason === 'stale', 'Visura oltre 6 mesi rilevata');
check(!isExtraEuCitizenship('ITALIANA') && !isExtraEuCitizenship('FRANCESE') && isExtraEuCitizenship('STATUNITENSE'), 'Cittadinanza UE vs extra-UE');

// 2. Helper rinominazione standard
check(isValidMediaCategory('NOMINA_AMMINISTRATORE') && !isValidMediaCategory('INESISTENTE'), 'Categorie valide inclusa NOMINA_AMMINISTRATORE');
check(sanitizeCustomSuffix('  Fronte: retro / 2026*  ') === 'Fronte retro 2026', 'Sanitizzazione suffisso libero');
check(formatStandardMediaName('CI_FRONTE_RETRO', 'Fronte retro 2026', 'scan.PDF') === 'CARTA_IDENTITA - Fronte retro 2026.pdf', 'Nome standard con testo opzionale');
check(formatStandardMediaName('VISURA_CAMERALE', '', 'doc.pdf') === 'VISURA_CAMERALE.pdf', 'Nome standard senza testo opzionale');
check(formatStandardMediaName('CI_FRONTE_RETRO', 'Copia', 'foto.jpg', 2) === 'CARTA_IDENTITA - Copia (2).jpg', 'Nome standard multi-upload numerato');
check(extractCustomSuffix('CARTA_IDENTITA - Fronte retro 2026 (2).pdf', 'CI_FRONTE_RETRO') === 'Fronte retro 2026', 'Estrazione suffisso esistente');
check(uniqueStandardMediaName('VISURA_CAMERALE.pdf', ['visura_camerale.pdf']) === 'VISURA_CAMERALE (2).pdf', 'Deduplica case-insensitive');

const DATA = tempDataDir('validation_docs_e2e_');
const srv = startServer(DATA, 3425);
try {
  await srv.ready();
  const A = await adminSession(srv.base, 'ValidationDocsE2E/1.0');
  const bill = await fakeBillPdf();

  // 3. Endpoint autorevole validate-places
  const vp = await A.call('POST', '/api/utils/validate-places', {
    places: [
      { key: 'ok', comune: 'Mantova', prov: 'MN' },
      { key: 'ko', comune: 'Mantova', prov: 'MI' }
    ],
    belfiore: ['F205', 'X999']
  });
  check(vp.status === 200 && vp.body.places.ok.ok === true && vp.body.places.ko.ok === false, 'validate-places Comune/Provincia', JSON.stringify(vp.body?.places));
  check(vp.body.belfiore.F205?.nome === 'MILANO' && vp.body.belfiore.X999 === null, 'validate-places Belfiore', JSON.stringify(vp.body?.belfiore));

  // 4. Allegati obbligatori condizionali in /api/issues
  const priv = (await A.call('POST', '/api/clients', {
    clientType: 'PRIVATE', cognome: 'Bozza', nome: 'Privato', consensoPrivacy: false
  })).body.client;
  const privIssues = (await A.call('GET', `/api/issues?clientId=${priv.id}`)).body.issues.map((i) => i.code);
  check(!privIssues.includes('visuraCamerale') && !privIssues.includes('consensoSenzaModulo') && !privIssues.includes('copiaDocumento') && !privIssues.includes('docIntestatarioCc'),
    'Privato bozza senza privacy né doc: nessun allegato obbligatorio richiesto', JSON.stringify(privIssues));

  const biz = (await A.call('POST', '/api/clients', {
    clientType: 'BUSINESS', ragioneSociale: 'Alfa Srl', partitaIva: '12345678903',
    consensoPrivacy: true, ccIntestatarioTipo: 'DIVERSO', modalitaPagamento: 'SDD'
  })).body.client;
  const bizIssues = (await A.call('GET', `/api/issues?clientId=${biz.id}`)).body.issues.map((i) => i.code);
  check(bizIssues.includes('visuraCamerale') && bizIssues.includes('consensoSenzaModulo') && bizIssues.includes('docIntestatarioCc'),
    'Azienda con privacy e C/C diverso: allegati obbligatori segnalati', JSON.stringify(bizIssues));

  const condo = (await A.call('POST', '/api/clients', {
    clientType: 'CONDOMINIUM', ragioneSociale: 'Condominio Sole', condominioConAmm: true
  })).body.client;
  const condoIssues = (await A.call('GET', `/api/issues?clientId=${condo.id}`)).body.issues.map((i) => i.code);
  check(condoIssues.includes('nominaAmministratore') && !condoIssues.includes('visuraCamerale'),
    'Condominio con amm.: nomina richiesta, visura NO', JSON.stringify(condoIssues));

  const privExtra = (await A.call('POST', '/api/clients', {
    clientType: 'PRIVATE', cognome: 'Extra', nome: 'Cliente', cittadinanza: 'STATUNITENSE', delegatoFlag: true
  })).body.client;
  const extraIssues = (await A.call('GET', `/api/issues?clientId=${privExtra.id}`)).body.issues.map((i) => i.code);
  check(extraIssues.includes('permessoSoggiorno') && extraIssues.includes('delegaImmobile'),
    'Privato extra-UE con delegato: permesso e delega richiesti', JSON.stringify(extraIssues));

  // 5. Classificazione e rinomina standard su upload, collisioni e PATCH
  const up1 = new FormData();
  up1.append('clientId', String(biz.id));
  up1.append('category', 'VISURA_CAMERALE');
  up1.append('customLabel', 'Aggiornata perché Q4');
  up1.append('renameStandard', '1');
  up1.append('files', new Blob([bill], { type: 'application/pdf' }), 'scansione123.pdf');
  const r1 = await A.call('POST', '/api/media/upload', up1);
  check(r1.status === 201 && r1.body.files[0].originalName === 'VISURA_CAMERALE - Aggiornata perché Q4.pdf', 'Upload rinomina standard con accenti', r1.body?.files?.[0]?.originalName);

  // Collisione stesso nome -> (2)
  const up2 = new FormData();
  up2.append('clientId', String(biz.id));
  up2.append('category', 'VISURA_CAMERALE');
  up2.append('customLabel', 'Aggiornata perché Q4');
  up2.append('renameStandard', '1');
  up2.append('files', new Blob([bill], { type: 'application/pdf' }), 'altra.pdf');
  const r2 = await A.call('POST', '/api/media/upload', up2);
  check(r2.status === 201 && r2.body.files[0].originalName === 'VISURA_CAMERALE - Aggiornata perché Q4 (2).pdf', 'Upload collisione numerata (2)', r2.body?.files?.[0]?.originalName);

  // Categoria non valida -> 400
  const upBad = new FormData();
  upBad.append('clientId', String(biz.id));
  upBad.append('category', 'TIPO_INESISTENTE');
  upBad.append('files', new Blob([bill], { type: 'application/pdf' }), 'x.pdf');
  check((await A.call('POST', '/api/media/upload', upBad)).status === 400, 'Categoria non valida rifiutata 400');

  // Upload legacy senza categoria mantiene nome originale
  const upLeg = new FormData();
  upLeg.append('clientId', String(biz.id));
  upLeg.append('files', new Blob([bill], { type: 'application/pdf' }), 'legacy-originale.pdf');
  const rLeg = await A.call('POST', '/api/media/upload', upLeg);
  check(rLeg.status === 201 && rLeg.body.files[0].originalName === 'legacy-originale.pdf', 'Upload API legacy senza categoria invariato');

  // PATCH riclassifica e rinomina
  const pat = await A.call('PATCH', `/api/media/${rLeg.body.files[0].id}`, { category: 'DOC_INTESTATARIO_CC', customLabel: 'CI coniuge', renameStandard: true });
  check(pat.status === 200 && pat.body.file.originalName === 'DOC_INTESTATARIO_CC - CI coniuge.pdf', 'PATCH riclassifica e rinomina', pat.body?.file?.originalName);

  // Verifica che gli issue soddisfatti siano spariti
  const bizAfter = (await A.call('GET', `/api/issues?clientId=${biz.id}`)).body.issues.map((i) => i.code);
  check(!bizAfter.includes('visuraCamerale') && !bizAfter.includes('docIntestatarioCc'), 'Issue visura e doc C/C spariscono dopo upload', JSON.stringify(bizAfter));

  // 6. Rinomina standard su /api/extraction/create-client
  const fdEx = new FormData();
  fdEx.append('file', new Blob([bill], { type: 'application/pdf' }), 'foto_wa.pdf');
  fdEx.append('category', 'BOLLETTA_LUCE');
  fdEx.append('customLabel', 'Enel ott-nov');
  fdEx.append('data', JSON.stringify({ client: { clientType: 'PRIVATE', cognome: 'IMPORT', nome: 'PROVA' }, supplyPoints: [{ commodity: 'LUCE', code: 'IT001E12345678' }] }));
  const exRes = await A.call('POST', '/api/extraction/create-client', fdEx);
  check(exRes.status === 201, 'create-client riuscito', exRes.status);
  const exCard = (await A.call('GET', `/api/clients/${exRes.body.clientId}`)).body;
  check(exCard.media[0]?.originalName === 'BOLLETTA_LUCE - Enel ott-nov.pdf', 'create-client rinomina standard', exCard.media[0]?.originalName);

  // 7. Bolletta obbligatoria su fornitura con POD
  const spIssuesBefore = (await A.call('GET', `/api/issues?clientId=${exRes.body.clientId}`)).body.issues.map((i) => i.code);
  check(!spIssuesBefore.includes('bollettaFornitura'), 'Fornitura con bolletta allegata: nessun issue bollettaFornitura');
  await A.call('POST', '/api/supply-points', { clientId: exRes.body.clientId, commodity: 'GAS', code: '00881234567890' });
  const spIssuesAfter = (await A.call('GET', `/api/issues?clientId=${exRes.body.clientId}`)).body.issues.map((i) => i.code);
  check(spIssuesAfter.includes('bollettaFornitura'), 'Fornitura senza bolletta: segnala bollettaFornitura');

  // 8. Blocco server CIN IBAN errato e REA errato
  const badIbanRes = await A.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'Cin', nome: 'Err', iban: 'IT60A0542811101000000123456' });
  check(badIbanRes.status === 400 && /CIN/i.test(badIbanRes.body.error), 'Server rifiuta IBAN con CIN errato');
  const badReaRes = await A.call('POST', '/api/clients', { clientType: 'BUSINESS', ragioneSociale: 'Rea Err', reaNumber: 'XX-123' });
  check(badReaRes.status === 400 && /REA/i.test(badReaRes.body.error), 'Server rifiuta REA con provincia inesistente');
  // 9. Studio dell'amministratore: partita IVA o codice fiscale di una persona
  const studio = (studioAmmPiva) => A.call('POST', '/api/clients', { clientType: 'CONDOMINIUM', ragioneSociale: `Condominio ${studioAmmPiva}`, studioAmmPiva });
  const [withCf, withVat, withBad] = [await studio(validCf), await studio('IT12345678903'), await studio('12345678900')];
  check(withCf.status === 201 && withCf.body.client.studioAmmPiva === validCf && withVat.body.client?.studioAmmPiva === '12345678903' && withBad.status === 400 && withBad.body.field === 'studioAmmPiva',
    'Studio amministratore: accetta CF e P.IVA, rifiuta un codice errato', JSON.stringify([withCf.status, withVat.status, withBad.status, withBad.body]));
} finally {
  srv.stop();
  await removeData(DATA);
}

console.log(chk.ok ? 'VALIDAZIONE E DOCUMENTI E2E: TUTTO OK' : 'VALIDAZIONE E DOCUMENTI E2E: ERRORI');
process.exitCode = chk.ok ? 0 : 1;
