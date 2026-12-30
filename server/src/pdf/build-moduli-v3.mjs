#!/usr/bin/env node
/**
 * build-moduli-v3.mjs
 * Genera i due moduli PDF universali compilabili v3.0 (Privati e Aziende/Condomini) in formato A4 (2 pagine).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_GUESS = path.resolve(__dirname, '../../..');
const APP_ROOT = path.basename(ROOT_GUESS) === 'dist' ? path.resolve(ROOT_GUESS, '../..') : ROOT_GUESS;
// Stessa cartella dati del server (db/connection.ts): con APP_DATA_DIR i modelli non finiscono mai nei dati veri (D15)
const DATA_DIR = process.env.APP_DATA_DIR ? path.resolve(process.env.APP_DATA_DIR) : path.join(APP_ROOT, 'data');
const TEMPLATES_DIR = path.join(DATA_DIR, 'templates');
const BELFIORE_TS = path.join(APP_ROOT, 'shared', 'src', 'comuni-belfiore.ts');

export function findBrowser() {
  const candidates = [
    process.env.PUPPETEER_EXECUTABLE_PATH,
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  throw new Error('Browser Edge/Chrome non trovato per la generazione dei template PDF.');
}

function getBelfioreTableString() {
  const ts = fs.readFileSync(BELFIORE_TS, 'utf8');
  const m = ts.match(/COMUNI_BELFIORE_B64\s*=\s*"([^"]+)"/);
  if (!m) return '';
  return zlib.inflateSync(Buffer.from(m[1], 'base64')).toString('utf8');
}

export function buildPdfValidationJs(belfioreTableStr) {
  const escapedBelf = (belfioreTableStr || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  return `
var COLOR_OK = ['RGB', 0.071, 0.149, 0.2];
var COLOR_VALID = ['RGB', 0.082, 0.502, 0.239];
var COLOR_ERR = ['RGB', 0.725, 0.11, 0.11];
var _autoSyncing = false;
var _autoCFPrivVal = '';
var _autoCFBusVal = '';
var _COMUNI_RAW = '${escapedBelf}';
var _comByName = null;
var _comByBelf = null;

function _trim(s) { return (s == null) ? '' : String(s).replace(/^\\s+|\\s+$/g, ''); }
function _normIt(s) {
  var t = _trim(s).toUpperCase();
  if (!t) return '';
  var map = {'\\u00C0':'A','\\u00C1':'A','\\u00C2':'A','\\u00C3':'A','\\u00C4':'A','\\u00C8':'E','\\u00C9':'E','\\u00CA':'E','\\u00CB':'E','\\u00CC':'I','\\u00CD':'I','\\u00CE':'I','\\u00CF':'I','\\u00D2':'O','\\u00D3':'O','\\u00D4':'O','\\u00D5':'O','\\u00D6':'O','\\u00D9':'U','\\u00DA':'U','\\u00DB':'U','\\u00DC':'U'};
  var out = '';
  for (var i = 0; i < t.length; i++) { var c = t.charAt(i); out += map[c] ? map[c] : c; }
  return out.replace(/[^A-Z0-9 '\\/\\-]/g, '').replace(/\\s+/g, ' ');
}
function _initComuni() {
  if (_comByName !== null) return;
  _comByName = {}; _comByBelf = {};
  if (!_COMUNI_RAW) return;
  var arr = _COMUNI_RAW.split('|');
  for (var i = 0; i < arr.length; i++) {
    var e = arr[i]; if (e.length < 7) continue;
    var obj = { b: e.substring(0, 4), p: e.substring(4, 6), n: e.substring(6) };
    _comByName[obj.n] = obj; _comByBelf[obj.b] = obj;
  }
}
function _findComune(name) {
  _initComuni();
  var k = _normIt(name); if (!k) return null;
  if (_comByName[k]) return _comByName[k];
  var alt = k.replace(/['\\-]/g, ' ').replace(/\\s+/g, ' ');
  return _comByName[alt] ? _comByName[alt] : null;
}
function _isNarrowHint(name) {
  return name.indexOf('prov') !== -1 || name.indexOf('_cap') !== -1 || name.indexOf('pot_') !== -1 ||
    name.indexOf('potenza_') !== -1 || name.indexOf('spesa_') !== -1 || name.indexOf('lettura') !== -1 ||
    name.indexOf('consumo') !== -1 || name.indexOf('ateco') !== -1 || name.indexOf('sdi') !== -1 ||
    name.indexOf('nascita_aaaa') !== -1 || name.indexOf('rilascio_aaaa') !== -1 ||
    name.indexOf('scadenza_aaaa') !== -1 || name.indexOf('mese_anno') !== -1 ||
    name.indexOf('visura_') !== -1 || name.indexOf('permesso_scad') !== -1;
}
function _markField(f, ok, hasVal) {
  if (!f) return;
  f.textColor = ok ? COLOR_OK : COLOR_ERR;
  var hf = this.getField('_hint_' + f.name);
  if (hf) {
    if (!hasVal && ok) hf.value = '';
    else if (ok) { hf.textColor = COLOR_VALID; hf.value = _isNarrowHint(f.name) ? 'OK' : 'Valido'; }
    else { hf.textColor = COLOR_ERR; hf.value = _isNarrowHint(f.name) ? 'Err' : 'Non valido'; }
  }
}
function _markHintTarget(targetName, ok, hasVal) {
  var hf = this.getField('_hint_' + targetName);
  if (!hf) return;
  if (!hasVal && ok) hf.value = '';
  else if (ok) { hf.textColor = COLOR_VALID; hf.value = _isNarrowHint(targetName) ? 'OK' : 'Valido'; }
  else { hf.textColor = COLOR_ERR; hf.value = _isNarrowHint(targetName) ? 'Err' : 'Non valido'; }
}
function _filterKey(mode, nextFieldName, maxLen) {
  if (event.willCommit) return;
  var ch = event.change; if (!ch) return;
  if (mode === 'digits') { if (!/^\\d*$/.test(ch)) { event.rc = false; return; } }
  else if (mode === 'alpha_upper') { ch = ch.toUpperCase(); if (!/^[A-Z]*$/.test(ch)) { event.rc = false; return; } event.change = ch; }
  else if (mode === 'alnum_upper') { ch = ch.toUpperCase().replace(/\\s+/g, ''); if (!/^[A-Z0-9]*$/.test(ch)) { event.rc = false; return; } event.change = ch; }
  else if (mode === 'upper') { event.change = ch.toUpperCase(); }
  if (nextFieldName) {
    var cur = (event.value == null) ? '' : String(event.value);
    var merged = (typeof AFMergeChange === 'function') ? AFMergeChange(event) : (cur.substring(0, event.selStart) + ch + cur.substring(event.selEnd));
    if (event.fieldFull || (maxLen > 0 && merged.length >= maxLen)) { var nf = this.getField(nextFieldName); if (nf) nf.setFocus(); }
  }
}
function _cfLetters(str, isName) {
  var clean = _normIt(str).replace(/[^A-Z]/g, ''); if (!clean) return '';
  var cons = clean.replace(/[AEIOU]/g, ''), vows = clean.replace(/[^AEIOU]/g, '');
  if (isName && cons.length >= 4) return cons.charAt(0) + cons.charAt(2) + cons.charAt(3);
  return (cons + vows + 'XXX').substring(0, 3);
}
function _cfCheckDigit(cf15) {
  var odd = {'0':1,'1':0,'2':5,'3':7,'4':9,'5':13,'6':15,'7':17,'8':19,'9':21,'A':1,'B':0,'C':5,'D':7,'E':9,'F':13,'G':15,'H':17,'I':19,'J':21,'K':2,'L':4,'M':18,'N':20,'O':11,'P':3,'Q':6,'R':8,'S':12,'T':14,'U':16,'V':10,'W':22,'X':25,'Y':24,'Z':23};
  var sum = 0;
  for (var i = 0; i < 15; i++) {
    var c = cf15.charAt(i);
    if (i % 2 === 0) sum += odd[c];
    else { var code = c.charCodeAt(0); sum += (code >= 48 && code <= 57) ? (code - 48) : (code - 65); }
  }
  return String.fromCharCode(65 + (sum % 26));
}
function _computeCF(cognome, nome, sex, gg, mm, aaaa, luogo) {
  var mMap = {1:'A',2:'B',3:'C',4:'D',5:'E',6:'H',7:'L',8:'M',9:'P',10:'R',11:'S',12:'T'};
  var c3 = _cfLetters(cognome, false), n3 = _cfLetters(nome, true);
  var yn = parseInt(aaaa, 10), mn = parseInt(mm, 10), dn = parseInt(gg, 10);
  var com = _findComune(luogo);
  if (!c3 || !n3 || (sex !== 'M' && sex !== 'F') || isNaN(yn) || isNaN(mn) || isNaN(dn) || !com) return '';
  if (String(aaaa).length !== 4 || mn < 1 || mn > 12 || dn < 1 || dn > 31) return '';
  if (sex === 'F') dn += 40;
  var cf15 = c3 + n3 + String(yn).substring(2, 4) + mMap[mn] + _pad2(dn) + com.b;
  return cf15 + _cfCheckDigit(cf15);
}
function _tryAutoCFPriv(overrideName, overrideVal) {
  var cfF = this.getField('codice_fiscale'); if (!cfF) return;
  var curCF = _trim(cfF.value); if (curCF && curCF !== _autoCFPrivVal) return;
  function _gv(n) { if (overrideName === n) return _trim(overrideVal); var fld = this.getField(n); return fld ? _trim(fld.value) : ''; }
  var mF = this.getField('sesso_m'), fF = this.getField('sesso_f'), sex = '';
  if (overrideName === 'sesso_m' && overrideVal === 'Yes') sex = 'M';
  else if (overrideName === 'sesso_f' && overrideVal === 'Yes') sex = 'F';
  else if (mF && mF.value === 'Yes') sex = 'M';
  else if (fF && fF.value === 'Yes') sex = 'F';
  var cf = _computeCF(_gv.call(this, 'cognome'), _gv.call(this, 'nome'), sex, _gv.call(this, 'nascita_gg'), _gv.call(this, 'nascita_mm'), _gv.call(this, 'nascita_aaaa'), _gv.call(this, 'luogo_nascita'));
  if (cf) { _autoCFPrivVal = cf; cfF.value = cf; _markField.call(this, cfF, true, true); }
}
function _tryAutoCFBus(overrideName, overrideVal) {
  var cfF = this.getField('rapp_cf'); if (!cfF) return;
  var curCF = _trim(cfF.value); if (curCF && curCF !== _autoCFBusVal) return;
  function _gv(n) { if (overrideName === n) return _trim(overrideVal); var fld = this.getField(n); return fld ? _trim(fld.value) : ''; }
  var mF = this.getField('rapp_sesso_m'), fF = this.getField('rapp_sesso_f'), sex = '';
  if (overrideName === 'rapp_sesso_m' && overrideVal === 'Yes') sex = 'M';
  else if (overrideName === 'rapp_sesso_f' && overrideVal === 'Yes') sex = 'F';
  else if (mF && mF.value === 'Yes') sex = 'M';
  else if (fF && fF.value === 'Yes') sex = 'F';
  var cf = _computeCF(_gv.call(this, 'rapp_cognome'), _gv.call(this, 'rapp_nome'), sex, _gv.call(this, 'rapp_nascita_gg'), _gv.call(this, 'rapp_nascita_mm'), _gv.call(this, 'rapp_nascita_aaaa'), _gv.call(this, 'rapp_luogo_nascita'));
  if (cf) { _autoCFBusVal = cf; cfF.value = cf; _markField.call(this, cfF, true, true); }
}
function _decodeOmo(ch) { var map = {'L':'0','M':'1','N':'2','P':'3','Q':'4','R':'5','S':'6','T':'7','U':'8','V':'9'}; return map[ch] ? map[ch] : ch; }
function _isValidCF(v) {
  var cf = _trim(v).toUpperCase().replace(/\\s+/g, ''); if (!cf) return { empty: true, ok: true };
  if (!/^[A-Z]{6}[0-9LMNPQRSTUV]{2}[ABCDEHLMPRST][0-9LMNPQRSTUV]{2}[A-Z][0-9LMNPQRSTUV]{3}[A-Z]$/.test(cf)) return { empty: false, ok: false };
  if (cf.charAt(15) !== _cfCheckDigit(cf.substring(0, 15))) return { empty: false, ok: false };
  var months = {'A':1,'B':2,'C':3,'D':4,'E':5,'H':6,'L':7,'M':8,'P':9,'R':10,'S':11,'T':12};
  var yy = parseInt(_decodeOmo(cf.charAt(6)) + _decodeOmo(cf.charAt(7)), 10);
  var mm = months[cf.charAt(8)];
  var dd = parseInt(_decodeOmo(cf.charAt(9)) + _decodeOmo(cf.charAt(10)), 10);
  var sex = (dd > 40) ? 'F' : 'M'; if (dd > 40) dd -= 40;
  if (dd < 1 || dd > 31) return { empty: false, ok: false };
  var yyyy = new Date(2018 + yy, mm - 1, dd) > new Date() ? 1900 + yy : 2000 + yy;
  return { empty: false, ok: true, cf: cf, dd: dd, mm: mm, yyyy: yyyy, sex: sex, belf: cf.substring(11, 15) };
}
function _isValidPIVA(v) {
  var p = _trim(v).replace(/\\s+/g, ''); if (!p) return { empty: true, ok: true };
  if (!/^\\d{11}$/.test(p) || p === '00000000000') return { empty: false, ok: false };
  var s = 0; for (var i = 0; i < 10; i++) { var d = parseInt(p.charAt(i), 10); if (i % 2 === 0) s += d; else { var x = d * 2; if (x > 9) x -= 9; s += x; } }
  return { empty: false, ok: ((10 - (s % 10)) % 10 === parseInt(p.charAt(10), 10)) };
}
function _isValidIBAN(v) {
  var ib = _trim(v).toUpperCase().replace(/\\s+/g, ''); if (!ib) return { empty: true, ok: true };
  if (ib.substring(0, 2) === 'IT') { if (!/^IT\\d{2}[A-Z]\\d{10}[A-Z0-9]{12}$/.test(ib)) return { empty: false, ok: false }; }
  else if (!/^[A-Z]{2}\\d{2}[A-Z0-9]{11,30}$/.test(ib)) return { empty: false, ok: false };
  var rearr = ib.substring(4) + ib.substring(0, 4), rem = 0;
  for (var i = 0; i < rearr.length; i++) { var code = rearr.charCodeAt(i); if (code >= 48 && code <= 57) rem = (rem * 10 + (code - 48)) % 97; else rem = (rem * 100 + (code - 55)) % 97; }
  return { empty: false, ok: (rem === 1) };
}
function _parseItNum(val) {
  var s = _trim(val).replace(/\\s+/g, '');
  if (/^\\d{1,3}(\\.\\d{3})+(,\\d+)?$/.test(s)) return parseFloat(s.replace(/\\./g, '').replace(',', '.'));
  if (/^\\d+([.,]\\d+)?$/.test(s)) return parseFloat(s.replace(',', '.'));
  return NaN;
}
function _isValidPhone(val) { var s = _trim(val); if (!/^[+\\d][\\d\\s\\-\\/().]{5,20}$/.test(s)) return false; var d = s.replace(/\\D/g, ''); return d.length >= 6 && d.length <= 15; }
function _pad2(n) { return (n < 10 ? '0' : '') + n; }
function _setIfEmpty(name, val) { var f = this.getField(name); if (f && !_trim(f.value) && val) f.value = val; }
function _syncBirthFromCF(res, prefix) {
  if (!res || !res.ok || res.empty) return true;
  var ggF = this.getField(prefix + '_gg'), mmF = this.getField(prefix + '_mm'), yyF = this.getField(prefix + '_aaaa');
  if (ggF && !_trim(ggF.value)) ggF.value = _pad2(res.dd);
  if (mmF && !_trim(mmF.value)) mmF.value = _pad2(res.mm);
  if (yyF && !_trim(yyF.value)) yyF.value = String(res.yyyy);
  if (res.belf) {
    _initComuni(); var com = _comByBelf[res.belf];
    if (com) {
      _setIfEmpty.call(this, (prefix === 'nascita') ? 'luogo_nascita' : 'rapp_luogo_nascita', com.n);
      _setIfEmpty.call(this, (prefix === 'nascita') ? 'prov_nascita' : 'rapp_prov_nascita', com.p);
    }
  }
  return true;
}
function _onAutoFill(sourceName, newVal) {
  if (_autoSyncing) return; _autoSyncing = true;
  try {
    var comProvMap = { 'luogo_nascita':'prov_nascita','residenza_comune':'residenza_prov','fornitura_comune':'fornitura_prov','rapp_luogo_nascita':'rapp_prov_nascita','rapp_res_comune':'rapp_res_prov','sede_legale_comune':'sede_legale_prov','sede_forn_comune':'sede_forn_prov','fatt_comune':'fatt_prov' };
    if (comProvMap[sourceName] && newVal) { var cm = _findComune(newVal); if (cm && cm.p) _setIfEmpty.call(this, comProvMap[sourceName], cm.p); }
    if (['cognome','nome','luogo_nascita','nascita_gg','nascita_mm','nascita_aaaa'].indexOf(sourceName) !== -1) _tryAutoCFPriv.call(this, sourceName, newVal);
    if (['rapp_cognome','rapp_nome','rapp_luogo_nascita','rapp_nascita_gg','rapp_nascita_mm','rapp_nascita_aaaa'].indexOf(sourceName) !== -1) _tryAutoCFBus.call(this, sourceName, newVal);
  } finally { _autoSyncing = false; }
}
function _validateMeseAnno(kind, val, f) {
  var mmVal = (kind === 'mm') ? val : _trim(this.getField('mese_anno_mm') ? this.getField('mese_anno_mm').value : '');
  var yyVal = (kind === 'aaaa') ? val : _trim(this.getField('mese_anno_aaaa') ? this.getField('mese_anno_aaaa').value : '');
  var okM = !mmVal || (/^\\d{1,2}$/.test(mmVal) && parseInt(mmVal, 10) >= 1 && parseInt(mmVal, 10) <= 12);
  var okY = !yyVal || (/^\\d{4}$/.test(yyVal) && parseInt(yyVal, 10) >= 1900 && parseInt(yyVal, 10) <= 2100);
  if (kind === 'mm' && okM && mmVal.length === 1) event.value = '0' + parseInt(mmVal, 10);
  f.textColor = (kind === 'mm' ? okM : okY) ? COLOR_OK : COLOR_ERR;
  _markHintTarget.call(this, 'mese_anno_mm', okM && okY, !!(mmVal && yyVal));
}
function _validateDatePart(kind, pfx, val, f) {
  var fg = (kind === 'dategg') ? val : _trim(this.getField(pfx + '_gg') ? this.getField(pfx + '_gg').value : '');
  var fm = (kind === 'datemm') ? val : _trim(this.getField(pfx + '_mm') ? this.getField(pfx + '_mm').value : '');
  var fy = (kind === 'dateaaaa') ? val : _trim(this.getField(pfx + '_aaaa') ? this.getField(pfx + '_aaaa').value : '');
  var okG = !fg || (/^\\d{1,2}$/.test(fg) && parseInt(fg, 10) >= 1 && parseInt(fg, 10) <= 31);
  var okM = !fm || (/^\\d{1,2}$/.test(fm) && parseInt(fm, 10) >= 1 && parseInt(fm, 10) <= 12);
  var okY = !fy || (/^\\d{4}$/.test(fy) && parseInt(fy, 10) >= 1900 && parseInt(fy, 10) <= 2100);
  if (kind === 'dategg' && okG && fg.length === 1) event.value = '0' + parseInt(fg, 10);
  if (kind === 'datemm' && okM && fm.length === 1) event.value = '0' + parseInt(fm, 10);
  f.textColor = (kind === 'dategg' ? okG : (kind === 'datemm' ? okM : okY)) ? COLOR_OK : COLOR_ERR;
  _markHintTarget.call(this, pfx + '_aaaa', okG && okM && okY, !!(fg && fm && fy && fy.length === 4));
  if (val) _onAutoFill.call(this, f.name, event.value);
}
function _validateField(rule) {
  var val = _trim(event.value), f = event.target;
  if (rule === 'sync') { _onAutoFill.call(this, f.name, val); return; }
  if (rule === 'mm' || rule === 'aaaa') { _validateMeseAnno.call(this, rule, val, f); return; }
  if (rule.indexOf('dategg:') === 0 || rule.indexOf('datemm:') === 0 || rule.indexOf('dateaaaa:') === 0) { var pts = rule.split(':'); _validateDatePart.call(this, pts[0], pts[1], val, f); return; }
  if (!val) { _markField.call(this, f, true, false); return; }
  if (rule === 'cf' || rule === 'cf_main' || rule === 'cf_rapp') {
    var res = _isValidCF(val); event.value = val.toUpperCase().replace(/\\s+/g, '');
    if (res.ok && rule === 'cf_main') _syncBirthFromCF.call(this, res, 'nascita');
    else if (res.ok && rule === 'cf_rapp') _syncBirthFromCF.call(this, res, 'rapp_nascita');
    _markField.call(this, f, res.ok, true);
    if (res.ok) _onAutoFill.call(this, f.name, event.value);
  } else if (rule === 'piva') {
    var r = _isValidPIVA(val); event.value = val.replace(/\\s+/g, ''); _markField.call(this, f, r.ok, true);
  } else if (rule === 'pivacf') {
    var cl = val.toUpperCase().replace(/\\s+/g, ''); event.value = cl;
    var okP = (/^\\d{11}$/.test(cl)) ? _isValidPIVA(cl).ok : (cl.length === 16 ? _isValidCF(cl).ok : false);
    _markField.call(this, f, okP, true);
  } else if (rule === 'iban') {
    var ri = _isValidIBAN(val); event.value = val.toUpperCase().replace(/\\s+/g, ''); _markField.call(this, f, ri.ok, true);
  } else if (rule === 'sdi') {
    event.value = val.toUpperCase().replace(/\\s+/g, ''); _markField.call(this, f, /^[A-Z0-9]{6,7}$/.test(event.value), true);
  } else if (rule === 'pod') {
    event.value = val.toUpperCase().replace(/\\s+/g, ''); _markField.call(this, f, /^IT(?:\\d{3}E\\d{8}[A-Z0-9]?|002E\\d{7}[A-Z])$/.test(event.value), true);
  } else if (rule === 'pdr') {
    event.value = val.replace(/\\s+/g, ''); _markField.call(this, f, /^\\d{14}$/.test(event.value), true);
  } else if (rule === 'cap') {
    _markField.call(this, f, /^\\d{5}$/.test(val), true);
  } else if (rule === 'prov') {
    var _provs = 'AG|AL|AN|AO|AP|AQ|AR|AT|AV|BA|BG|BI|BL|BN|BO|BR|BS|BT|BZ|CA|CB|CE|CH|CL|CN|CO|CR|CS|CT|CZ|EE|EN|FC|FE|FG|FI|FM|FR|GE|GO|GR|IM|IS|KR|LC|LE|LI|LO|LT|LU|MB|MC|ME|MI|MN|MO|MS|MT|NA|NO|NU|OR|PA|PC|PD|PE|PG|PI|PN|PO|PR|PT|PU|PV|PZ|RA|RC|RE|RG|RI|RM|RN|RO|SA|SI|SO|SP|SR|SS|SU|SV|TA|TE|TN|TO|TP|TR|TS|TV|UD|VA|VB|VC|VE|VI|VR|VT|VV';
    event.value = val.toUpperCase(); _markField.call(this, f, new RegExp('^(' + _provs + ')$').test(event.value), true);
  } else if (rule === 'email') {
    _markField.call(this, f, /^[^\\s@]+@[^\\s@]+\\.[^\\s@]{2,}$/.test(val), true);
  } else if (rule === 'ateco') {
    _markField.call(this, f, /^\\d{2}(\\.\\d{2}(\\.\\d{1,2})?)?$/.test(val), true);
  } else if (rule === 'num') {
    _markField.call(this, f, !isNaN(_parseItNum(val)), true);
  } else if (rule === 'phone') {
    _markField.call(this, f, _isValidPhone(val), true);
  } else if (rule === 'upper' || rule === 'alnum_upper') {
    event.value = (rule === 'alnum_upper') ? val.toUpperCase().replace(/\\s+/g, '') : val.toUpperCase();
    _onAutoFill.call(this, f.name, event.value);
  }
}
`;
}

function encAa(obj) { return Buffer.from(JSON.stringify(obj), 'utf8').toString('base64'); }
function combHtml(name, len, tu, keyMode, nextField, valRule, sepAfter = []) {
  const sepSet = new Set(sepAfter || []);
  const cells = Array.from({ length: len }, (_, i) => {
    const isSep = sepSet.has(i + 1) && (i + 1) < len;
    return `<span class="cell${isSep ? ' sep' : ''}"></span>`;
  }).join('');
  const aa = encAa({ k: keyMode || '', next: nextField || '', v: valRule || '', max: len });
  return `<div class="comb" data-field="${name}" data-type="comb" data-maxlen="${len}" data-tu="${tu}" data-aa="${aa}">${cells}</div>`;
}
function textHtml(name, tu, keyMode, valRule) {
  const aa = encAa({ k: keyMode || '', next: '', v: valRule || '' });
  return `<div class="box" data-field="${name}" data-type="text" data-tu="${tu}" data-aa="${aa}"></div>`;
}
function chkHtml(name, label, extraJs = '') {
  const aa = extraJs ? ` data-aa="${encAa({ u: extraJs })}"` : '';
  return `<span class="chk-item"><span class="chk" data-field="${name}" data-type="checkbox" data-tu="${label}"${aa}></span><span class="chk-lbl">${label}</span></span>`;
}
function hintHtml(targetName, isNarrow = false) {
  return `<span class="hint${isNarrow ? ' narrow' : ''}" data-field="_hint_${targetName}" data-type="hint"></span>`;
}
function dateCombHtml(pfx, tuBase, nextAfterYear = '') {
  return `<div class="date-row">` +
    combHtml(`${pfx}_gg`, 2, `${tuBase} - Giorno`, 'digits', `${pfx}_mm`, `dategg:${pfx}`) +
    `<span class="slash">/</span>` +
    combHtml(`${pfx}_mm`, 2, `${tuBase} - Mese`, 'digits', `${pfx}_aaaa`, `datemm:${pfx}`) +
    `<span class="slash">/</span>` +
    combHtml(`${pfx}_aaaa`, 4, `${tuBase} - Anno`, 'digits', nextAfterYear, `dateaaaa:${pfx}`) +
    `</div>`;
}
function exclusiveJs(groupIds, currentId, extra = '') {
  const others = groupIds.filter(id => id !== currentId).map(id => `var f_${id}=this.getField('${id}');if(f_${id})f_${id}.value='Off';`).join('');
  return `if(event.target.value!=='Off'){${others}}${extra}`;
}

function sharedCss(variant) {
  const mode = variant === true ? 'business' : variant === false || !variant ? 'privati' : variant;
  const compact = mode === 'business';
  const isCondo = mode === 'condomini';
  const padY = compact ? '4.5mm' : '4.8mm';
  const boxH = compact ? '5.4mm' : '5.8mm';
  const noteH = compact ? '9.5mm' : '10.5mm';
  const secGap = compact ? '1.35mm' : '1.6mm';
  const rowGap = compact ? '0.95mm' : '1.1mm';
  const cardPad = compact ? '1.15mm 1.9mm 1.35mm' : '1.3mm 1.9mm 1.55mm';
  const secHdrH = '4.2mm';
  const lblSize = '5.6pt';
  const chkRowH = compact ? '4.7mm' : '5.0mm';
  const accentBg = compact ? '#9a3412' : isCondo ? '#0f766e' : '#0c4a6e';
  const accentBorder = compact ? '#7c2d12' : isCondo ? '#115e59' : '#082f49';
  const accentSoft = compact ? '#fff7ed' : isCondo ? '#f0fdfa' : '#f0f9ff';
  // Section headers: orange for companies, teal for condominiums, blue for private customers
  const accentHead = compact ? '#ffedd5' : isCondo ? '#ccfbf1' : '#e0f2fe';
  const accentLine = compact ? '#c2703d' : isCondo ? '#0d9488' : '#5b8fb0';
  return `
    @page { size: 210mm 297mm; margin: 0; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { width: 210mm; margin: 0; padding: 0; background: #fff; font-family: 'Segoe UI', Arial, Helvetica, sans-serif; color: #0f172a; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .page {
      width: 210mm; height: 297mm;
      padding: ${padY} 6mm;
      display: flex; flex-direction: column;
      overflow: hidden; position: relative;
      page-break-after: always;
    }
    .page:last-child { page-break-after: auto; }
    .hdr { flex-shrink: 0; display: flex; align-items: stretch; justify-content: space-between; border-bottom: 1.8pt solid ${accentBg}; padding-bottom: 1.6mm; margin-bottom: 1.4mm; gap: 4mm; }
    .hdr-left { display: flex; flex-direction: column; justify-content: center; gap: 1mm; flex: 0 0 auto; max-width: 84mm; }
    .hdr-ver-row { display: flex; align-items: center; gap: 1.6mm; }
    .hdr-ver { display: inline-block; font-size: 6pt; font-weight: 800; letter-spacing: 0.4pt; color: ${accentBg}; background: ${accentSoft}; border: 0.6pt solid ${accentBg}; border-radius: 0.8mm; padding: 0.35mm 1.6mm; }
    .hdr-badge { display: inline-flex; align-items: center; background: ${accentBg}; color: #fff; border: 0.7pt solid ${accentBorder}; border-radius: 1.2mm; padding: 1.4mm 3.0mm; }
    .hdr-badge-title { font-size: 13pt; font-weight: 900; letter-spacing: 0.4pt; line-height: 1.05; white-space: nowrap; }
    /* Titoli lunghi: interi nella colonna di sinistra */
    .hdr-badge-title.medium { font-size: 11.5pt; }
    .hdr-badge-title.long { font-size: 9.6pt; line-height: 1.42; }
    .hdr-sub { font-size: 6.4pt; font-weight: 700; color: #334155; letter-spacing: 0.4pt; }
    .hdr-right { flex: 1; display: flex; flex-direction: column; gap: 1mm; max-width: 108mm; }
    .hdr-top-row { display: grid; grid-template-columns: 44mm 61mm; gap: 3mm; }
    .strip { flex-shrink: 0; display: flex; align-items: center; justify-content: space-between; background: #f1f5f9; border: 0.65pt solid #94a3b8; border-radius: 1mm; padding: 1.1mm 2.2mm; margin-bottom: ${secGap}; font-size: 6.4pt; overflow: hidden; }
    .strip-group { display: flex; align-items: center; gap: 2mm; }
    .strip-lbl { font-weight: 800; color: #0f2744; font-size: ${lblSize}; }
    .strip-sep { width: 0.6pt; height: 3.8mm; background: #94a3b8; }
    .card { flex-shrink: 0; border: 0.65pt solid ${accentLine}; border-radius: 1.1mm; margin-bottom: ${secGap}; overflow: hidden; background: #fff; }
    .card-hdr { background: ${accentHead}; border-bottom: 0.6pt solid ${accentLine}; height: ${secHdrH}; padding: 0 2mm; display: flex; align-items: center; justify-content: space-between; overflow: hidden; }
    .card-hdr-title { font-size: 6.6pt; font-weight: 800; color: ${accentBorder}; letter-spacing: 0.2pt; white-space: nowrap; }
    .card-body { padding: ${cardPad}; display: flex; flex-direction: column; gap: ${rowGap}; }
    .row { display: grid; gap: 1.9mm; align-items: end; }
    .f { display: flex; flex-direction: column; min-width: 0; }
    .f-head { position: relative; display: flex; align-items: center; justify-content: space-between; margin-bottom: 0.35mm; height: 2.45mm; overflow: hidden; }
    .lbl { font-size: ${lblSize}; font-weight: 700; color: #1e293b; letter-spacing: 0.1pt; white-space: nowrap; }
    .hint { position: absolute; right: 0; top: 0; width: 12mm; height: 2.45mm; display: inline-block; pointer-events: none; }
    .hint.narrow { width: 5.5mm; }
    .box { height: ${boxH}; border: 0.65pt solid #64748b; border-radius: 0.5mm; background: #fff; width: 100%; }
    .box.note { height: ${noteH}; background-image: linear-gradient(to bottom, transparent 49%, #cbd5e1 49%, #cbd5e1 51%, transparent 51%); }
    .box.sig { height: 14mm; border: 0.75pt dashed #475569; background: #f8fafc; }
    .comb { height: ${boxH}; display: flex; width: 100%; border: 0.65pt solid #64748b; border-radius: 0.5mm; background: #fff; overflow: hidden; }
    .comb .cell { flex: 1; border-right: 0.45pt solid #94a3b8; height: 100%; }
    .comb .cell.sep { box-shadow: inset -1.35pt 0 0 #0f2744; border-right: 0.45pt solid #0f2744; }
    .comb .cell:last-child { border-right: none; box-shadow: none; }
    .date-row { display: flex; align-items: center; gap: 0.6mm; width: 100%; }
    .date-row .comb:nth-child(1) { flex: 2; }
    .date-row .comb:nth-child(3) { flex: 2; }
    .date-row .comb:nth-child(5) { flex: 4; }
    .slash { font-weight: 700; color: #475569; font-size: 8pt; line-height: 1; }
    .ma-row { display: flex; align-items: center; gap: 0.8mm; width: 100%; }
    .ma-row .comb:nth-child(1) { flex: 2; }
    .ma-row .comb:nth-child(3) { flex: 4; }
    .chk-box { height: ${boxH}; border: 0.65pt solid #cbd5e1; border-radius: 0.5mm; background: #f8fafc; display: flex; align-items: center; flex-wrap: nowrap; gap: 1.6mm; padding: 0 1.4mm; overflow: hidden; }
    .chk-box.compact { height: ${chkRowH}; }
    .chk-item { display: inline-flex; align-items: center; gap: 0.9mm; white-space: nowrap; }
    .chk { width: 3.1mm; height: 3.1mm; border: 0.75pt solid #334155; border-radius: 0.4mm; background: #fff; display: inline-block; flex-shrink: 0; }
    .chk-lbl { font-size: 6.15pt; font-weight: 500; color: #0f172a; }
    .catasto-row { display: flex; align-items: center; gap: 0.8mm; width: 100%; }
    .catasto-row .box { flex: 1; }
    .footer-note { margin-top: auto; padding-top: 1.2mm; border-top: 0.5pt solid #cbd5e1; font-size: 5.5pt; color: #475569; display: flex; justify-content: space-between; }
  `;
}

function measureScript() {
  return `
  <script>
    (function() {
      const pages = Array.from(document.querySelectorAll('.page'));
      const items = [];
      const issues = [];
      const pageMetrics = [];
      pages.forEach((page, pageIndex) => {
        const pr = page.getBoundingClientRect();
        pageMetrics.push({ pageIndex, scrollH: page.scrollHeight, clientH: page.clientHeight, scrollW: page.scrollWidth, clientW: page.clientWidth });
        if (page.scrollHeight > page.clientHeight + 2) {
          issues.push('OVERFLOW-Y PAGE ' + (pageIndex + 1) + ': scrollH=' + page.scrollHeight + ' clientH=' + page.clientHeight);
        }
        page.querySelectorAll('[data-field]').forEach(el => {
          const r = el.getBoundingClientRect();
          items.push({
            pageIndex,
            name: el.dataset.field,
            type: el.dataset.type,
            maxlen: el.dataset.maxlen ? parseInt(el.dataset.maxlen, 10) : 0,
            tu: el.dataset.tu || '',
            aa: el.dataset.aa ? JSON.parse(atob(el.dataset.aa)) : null,
            x1: (r.left - pr.left) / pr.width,
            x2: (r.right - pr.left) / pr.width,
            y1: (r.top - pr.top) / pr.height,
            y2: (r.bottom - pr.top) / pr.height
          });
        });
        page.querySelectorAll('.hdr-badge, .chk-box, .strip, .card-hdr, .f-head, .card').forEach(el => {
          if (el.scrollWidth > el.clientWidth + 1.5) {
            issues.push('OVERFLOW-X P' + (pageIndex+1) + ' [' + el.className + ']: "' + el.textContent.trim().slice(0, 50) + '"');
          }
        });
        page.querySelectorAll('.card').forEach(card => {
          const cr = card.getBoundingClientRect();
          card.querySelectorAll('.box, .comb, .chk-box').forEach(el => {
            const er = el.getBoundingClientRect();
            if (er.bottom > cr.bottom - 1.0 || er.right > cr.right - 1.0 || er.left < cr.left + 1.0) {
              issues.push('FIELD-CLIP P' + (pageIndex+1) + ' [' + (el.dataset.field || el.className) + ']');
            }
          });
        });
      });
      const out = document.createElement('script');
      out.id = '__MEASURE_DATA__';
      out.type = 'application/json';
      out.textContent = JSON.stringify({ pageMetrics, issues, items });
      document.body.appendChild(out);
    })();
  </script>`;
}

/** Versione e nome dell'agenzia in cima a ogni pagina: finché il nome non è scritto c'è solo la versione. */
const versionLine = (cfg) => `VERSIONE ${cfg.versionLabel}${cfg.agencyName ? ` · ${cfg.agencyName}` : ''}`;

function buildPrivatiHtml(cfg) {
  const opGrp = ['op_switch', 'op_voltura', 'op_subentro', 'op_prima_att'];
  const sexGrp = ['sesso_m', 'sesso_f'];
  const docGrp = ['doc_ci', 'doc_patente', 'doc_passaporto'];
  const titGrp = ['titolo_proprietario', 'titolo_affitto', 'titolo_comodato', 'titolo_usufrutto', 'titolo_altro'];
  const lTipGrp = ['luce_dom_res', 'luce_non_res', 'luce_pertinenza'];
  const lTenGrp = ['luce_bt_230', 'luce_bt_400', 'luce_mt'];
  const lFasGrp = ['luce_monofase', 'luce_trifase'];
  const lMerGrp = ['luce_mercato_libero', 'luce_mercato_tutela'];
  const gTipGrp = ['gas_dom_res', 'gas_non_res', 'gas_condominiale'];
  const gMerGrp = ['gas_mercato_libero', 'gas_mercato_vuln'];
  const pagGrp = ['pag_sdd', 'pag_bollettino'];
  const bolGrp = ['bolletta_web', 'bolletta_cartacea'];
  const ccGrp = ['cc_stesso_cliente', 'cc_diverso', 'cc_cointestato'];
  const contattoGrp = ['contatto_appuntamento', 'contatto_porta', 'contatto_cliente'];

  const copyResJs = `if(event.target.value!=='Off'){['via','civ','cap','comune','prov'].forEach(function(k){var s=this.getField('residenza_'+k),d=this.getField('fornitura_'+k);if(s&&d)d.value=s.value;},this);}`;
  const syncCcJs = `if(event.target.value!=='Off'){var cg=_trim(this.getField('cognome').value),nm=_trim(this.getField('nome').value),cf=_trim(this.getField('codice_fiscale').value);var fn=_trim(cg+' '+nm);if(fn&&this.getField('cc_intestatario_nome'))this.getField('cc_intestatario_nome').value=fn;if(cf&&this.getField('cc_intestatario_cf'))this.getField('cc_intestatario_cf').value=cf;}`;

  return `<!DOCTYPE html><html lang="it"><head><meta charset="UTF-8"><title>Modulo Privato Luce &amp; Gas (v${cfg.versionLabel})</title>
<style>${sharedCss(false)}</style></head><body>
<div class="page">
  <div class="hdr">
    <div class="hdr-left">
      <div class="hdr-ver-row">
        <span class="hdr-ver">${versionLine(cfg)}</span>
      </div>
      <div class="hdr-badge"><span class="hdr-badge-title">MODULO PRIVATO UNIVERSALE</span></div>
      <span class="hdr-sub">${cfg.subtitle} · PAG. 1/2</span>
    </div>
    <div class="hdr-right">
      <div class="hdr-top-row">
        <div class="f">
          <div class="f-head"><span class="lbl">MESE / ANNO</span>${hintHtml('mese_anno_mm', true)}</div>
          <div class="ma-row">${combHtml('mese_anno_mm', 2, 'Mese', 'digits', 'mese_anno_aaaa', 'mm')}<span class="slash">/</span>${combHtml('mese_anno_aaaa', 4, 'Anno', 'digits', 'data_gg', 'aaaa')}</div>
        </div>
        <div class="f">
          <div class="f-head"><span class="lbl">DATA COMPILAZIONE</span>${hintHtml('data_aaaa')}</div>
          ${dateCombHtml('data', 'Data', 'offerta_tariffa')}
        </div>
      </div>
      <div class="f"><div class="f-head"><span class="lbl">OFFERTA / TARIFFA / CTE</span></div>${textHtml('offerta_tariffa', 'Offerta / Tariffa', '', '')}</div>
    </div>
  </div>

  <div class="strip">
    <div class="strip-group"><span class="strip-lbl">FORNITURA:</span>${chkHtml('fornitura_luce', 'Luce')}${chkHtml('fornitura_gas', 'Gas')}</div>
    <div class="strip-sep"></div>
    <div class="strip-group"><span class="strip-lbl">OPERAZIONE:</span>${chkHtml('op_switch', 'Switch', exclusiveJs(opGrp, 'op_switch'))}${chkHtml('op_voltura', 'Voltura', exclusiveJs(opGrp, 'op_voltura'))}${chkHtml('op_subentro', 'Subentro', exclusiveJs(opGrp, 'op_subentro'))}${chkHtml('op_prima_att', 'Prima Attiv.', exclusiveJs(opGrp, 'op_prima_att'))}</div>
  </div>

  <div class="card">
    <div class="card-hdr"><span class="card-hdr-title">1. DATI ANAGRAFICI, CONTATTI E DOCUMENTO</span></div>
    <div class="card-body">
      <div class="row" style="grid-template-columns: 1fr 1fr 22mm 47mm;">
        <div class="f"><div class="f-head"><span class="lbl">COGNOME</span></div>${textHtml('cognome', 'Cognome', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">NOME</span></div>${textHtml('nome', 'Nome', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">SESSO</span></div><div class="chk-box">${chkHtml('sesso_m', 'M', exclusiveJs(sexGrp, 'sesso_m'))}${chkHtml('sesso_f', 'F', exclusiveJs(sexGrp, 'sesso_f'))}</div></div>
        <div class="f"><div class="f-head"><span class="lbl">DATA DI NASCITA</span>${hintHtml('nascita_aaaa', true)}</div>${dateCombHtml('nascita', 'Data nascita', 'luogo_nascita')}</div>
      </div>
      <div class="row" style="grid-template-columns: 1fr 13mm 85mm;">
        <div class="f"><div class="f-head"><span class="lbl">NATO/A A</span></div>${textHtml('luogo_nascita', 'Comune nascita', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">PROV.</span>${hintHtml('prov_nascita', true)}</div>${combHtml('prov_nascita', 2, 'Provincia nascita', 'alpha_upper', 'codice_fiscale', 'prov')}</div>
        <div class="f"><div class="f-head"><span class="lbl">CODICE FISCALE</span>${hintHtml('codice_fiscale')}</div>${combHtml('codice_fiscale', 16, 'Codice Fiscale', 'alnum_upper', 'email', 'cf_main', [3, 6, 11, 15])}</div>
      </div>
      <div class="row" style="grid-template-columns: 1.9fr 1.0fr 1.0fr;">
        <div class="f"><div class="f-head"><span class="lbl">E-MAIL (OBBLIG. MAGGIORANZA FORNITORI)</span>${hintHtml('email')}</div>${textHtml('email', 'E-mail', '', 'email')}</div>
        <div class="f"><div class="f-head"><span class="lbl">CELLULARE (QC / OTP)</span>${hintHtml('cellulare')}</div>${textHtml('cellulare', 'Cellulare', '', 'phone')}</div>
        <div class="f"><div class="f-head"><span class="lbl">TELEFONO FISSO / ALTRO</span>${hintHtml('telefono_fisso')}</div>${textHtml('telefono_fisso', 'Telefono fisso', '', 'phone')}</div>
      </div>
      <div class="row" style="grid-template-columns: 1.35fr 1.15fr;">
        <div class="f"><div class="f-head"><span class="lbl">DOCUMENTO D'IDENTITÀ</span></div><div class="chk-box">${chkHtml('doc_ci', 'C.I. / CIE', exclusiveJs(docGrp, 'doc_ci'))}${chkHtml('doc_patente', 'Patente', exclusiveJs(docGrp, 'doc_patente'))}${chkHtml('doc_passaporto', 'Passaporto', exclusiveJs(docGrp, 'doc_passaporto'))}</div></div>
        <div class="f"><div class="f-head"><span class="lbl">N° DOCUMENTO</span></div>${textHtml('num_documento', 'Numero documento', 'upper', 'upper')}</div>
      </div>
      <div class="row" style="grid-template-columns: 1fr 47mm 47mm;">
        <div class="f"><div class="f-head"><span class="lbl">EMESSO DA</span></div>${textHtml('emesso_da', 'Emesso da', '', '')}</div>
        <div class="f"><div class="f-head"><span class="lbl">DATA RILASCIO</span>${hintHtml('rilascio_aaaa', true)}</div>${dateCombHtml('rilascio', 'Data rilascio', 'scadenza_gg')}</div>
        <div class="f"><div class="f-head"><span class="lbl">DATA SCADENZA</span>${hintHtml('scadenza_aaaa', true)}</div>${dateCombHtml('scadenza', 'Data scadenza', 'voltura_prec_intestatario')}</div>
      </div>
      <div class="row" style="grid-template-columns: 1fr 85mm;">
        <div class="f"><div class="f-head"><span class="lbl">PRECEDENTE INTESTATARIO (SE VOLTURA)</span></div>${textHtml('voltura_prec_intestatario', 'Precedente intestatario', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">C.F. PRECEDENTE INTESTATARIO</span>${hintHtml('voltura_prec_cf')}</div>${combHtml('voltura_prec_cf', 16, 'CF precedente', 'alnum_upper', 'residenza_via', 'cf', [3, 6, 11, 15])}</div>
      </div>
    </div>
  </div>

  <div class="card">
    <div class="card-hdr"><span class="card-hdr-title">2. INDIRIZZI E DATI IMMOBILE</span>${chkHtml('fornitura_uguale_res', 'Fornitura uguale a residenza', copyResJs)}</div>
    <div class="card-body">
      <div class="row" style="grid-template-columns: 1fr 16mm 25mm 46mm 13mm;">
        <div class="f"><div class="f-head"><span class="lbl">INDIRIZZO DI RESIDENZA</span></div>${textHtml('residenza_via', 'Indirizzo residenza', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">N° CIV.</span></div>${textHtml('residenza_civ', 'Civico residenza', '', 'sync')}</div>
        <div class="f"><div class="f-head"><span class="lbl">CAP</span>${hintHtml('residenza_cap', true)}</div>${combHtml('residenza_cap', 5, 'CAP residenza', 'digits', 'residenza_comune', 'cap')}</div>
        <div class="f"><div class="f-head"><span class="lbl">COMUNE DI RESIDENZA</span></div>${textHtml('residenza_comune', 'Comune residenza', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">PROV.</span>${hintHtml('residenza_prov', true)}</div>${combHtml('residenza_prov', 2, 'Provincia residenza', 'alpha_upper', 'fornitura_via', 'prov')}</div>
      </div>
      <div class="row" style="grid-template-columns: 1fr 16mm 16mm 25mm 46mm 13mm;">
        <div class="f"><div class="f-head"><span class="lbl">INDIRIZZO FORNITURA</span></div>${textHtml('fornitura_via', 'Indirizzo fornitura', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">N° CIV.</span></div>${textHtml('fornitura_civ', 'Civico fornitura', '', '')}</div>
        <div class="f"><div class="f-head"><span class="lbl">SC./INT.</span></div>${textHtml('fornitura_scala_int', 'Scala/Interno', '', '')}</div>
        <div class="f"><div class="f-head"><span class="lbl">CAP</span>${hintHtml('fornitura_cap', true)}</div>${combHtml('fornitura_cap', 5, 'CAP fornitura', 'digits', 'fornitura_comune', 'cap')}</div>
        <div class="f"><div class="f-head"><span class="lbl">COMUNE FORNITURA</span></div>${textHtml('fornitura_comune', 'Comune fornitura', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">PROV.</span>${hintHtml('fornitura_prov', true)}</div>${combHtml('fornitura_prov', 2, 'Provincia fornitura', 'alpha_upper', 'catasto_foglio', 'prov')}</div>
      </div>
      <div class="row" style="grid-template-columns: 2.55fr 0.62fr 0.62fr 0.62fr;">
        <div class="f"><div class="f-head"><span class="lbl">TITOLO IMMOBILE (L. 80/2014)</span></div><div class="chk-box">${chkHtml('titolo_proprietario', 'Proprietà', exclusiveJs(titGrp, 'titolo_proprietario'))}${chkHtml('titolo_affitto', 'Affitto', exclusiveJs(titGrp, 'titolo_affitto'))}${chkHtml('titolo_comodato', 'Comodato', exclusiveJs(titGrp, 'titolo_comodato'))}${chkHtml('titolo_usufrutto', 'Usufrutto', exclusiveJs(titGrp, 'titolo_usufrutto'))}${chkHtml('titolo_altro', 'Altro', exclusiveJs(titGrp, 'titolo_altro'))}</div></div>
        <div class="f"><div class="f-head"><span class="lbl">FOGLIO</span></div>${textHtml('catasto_foglio', 'Foglio', '', '')}</div>
        <div class="f"><div class="f-head"><span class="lbl">PARTICELLA</span></div>${textHtml('catasto_particella', 'Particella', '', '')}</div>
        <div class="f"><div class="f-head"><span class="lbl">SUBALTERNO</span></div>${textHtml('catasto_subalterno', 'Subalterno', '', '')}</div>
      </div>
    </div>
  </div>

  <div class="card">
    <div class="card-hdr"><span class="card-hdr-title">3. FORNITURA ENERGIA ELETTRICA (LUCE)</span></div>
    <div class="card-body">
      <div class="row" style="grid-template-columns: 72mm 1fr 68mm;">
        <div class="f"><div class="f-head"><span class="lbl">CODICE POD</span>${hintHtml('luce_pod')}</div>${combHtml('luce_pod', 15, 'Codice POD', 'alnum_upper', 'luce_fornitore_uscente', 'pod', [2, 5, 6, 14])}</div>
        <div class="f"><div class="f-head"><span class="lbl">FORNITORE USCENTE LUCE</span></div>${textHtml('luce_fornitore_uscente', 'Fornitore uscente luce', '', '')}</div>
        <div class="f"><div class="f-head"><span class="lbl">TIPOLOGIA CLIENTE</span></div><div class="chk-box">${chkHtml('luce_dom_res', 'Dom. Res.', exclusiveJs(lTipGrp, 'luce_dom_res'))}${chkHtml('luce_non_res', 'Non Res.', exclusiveJs(lTipGrp, 'luce_non_res'))}${chkHtml('luce_pertinenza', 'Pertin.', exclusiveJs(lTipGrp, 'luce_pertinenza'))}</div></div>
      </div>
      <div class="row" style="grid-template-columns: 0.75fr 0.75fr 0.9fr 0.85fr 1.2fr;">
        <div class="f"><div class="f-head"><span class="lbl">POT. IMP. (KW)</span>${hintHtml('luce_potenza_imp', true)}</div>${textHtml('luce_potenza_imp', 'Potenza imp. kW', '', 'num')}</div>
        <div class="f"><div class="f-head"><span class="lbl">POT. DISP. (KW)</span>${hintHtml('luce_pot_disp', true)}</div>${textHtml('luce_pot_disp', 'Potenza disp. kW', '', 'num')}</div>
        <div class="f"><div class="f-head"><span class="lbl">CONSUMO (KWH/A)</span>${hintHtml('luce_consumo_annuo', true)}</div>${textHtml('luce_consumo_annuo', 'Consumo annuo kWh', '', 'num')}</div>
        <div class="f"><div class="f-head"><span class="lbl">SPESA (€/ANNO)</span>${hintHtml('luce_spesa_annua', true)}</div>${textHtml('luce_spesa_annua', 'Spesa annua', '', 'num')}</div>
        <div class="f"><div class="f-head"><span class="lbl">DISTRIBUTORE LOCALE</span></div>${textHtml('luce_distributore', 'Distributore luce', '', '')}</div>
      </div>
      <div class="row" style="grid-template-columns: 1.25fr 0.9fr 1.0fr;">
        <div class="f"><div class="f-head"><span class="lbl">TENSIONE</span></div><div class="chk-box compact">${chkHtml('luce_bt_230', 'BT 230V', exclusiveJs(lTenGrp, 'luce_bt_230'))}${chkHtml('luce_bt_400', 'BT 400V', exclusiveJs(lTenGrp, 'luce_bt_400'))}${chkHtml('luce_mt', 'MT', exclusiveJs(lTenGrp, 'luce_mt'))}</div></div>
        <div class="f"><div class="f-head"><span class="lbl">FASI</span></div><div class="chk-box compact">${chkHtml('luce_monofase', 'Monof.', exclusiveJs(lFasGrp, 'luce_monofase'))}${chkHtml('luce_trifase', 'Trif.', exclusiveJs(lFasGrp, 'luce_trifase'))}</div></div>
        <div class="f"><div class="f-head"><span class="lbl">MERCATO</span></div><div class="chk-box compact">${chkHtml('luce_mercato_libero', 'Libero', exclusiveJs(lMerGrp, 'luce_mercato_libero'))}${chkHtml('luce_mercato_tutela', 'Tutela/STG', exclusiveJs(lMerGrp, 'luce_mercato_tutela'))}</div></div>
      </div>
    </div>
  </div>

  <div class="card">
    <div class="card-hdr"><span class="card-hdr-title">4. FORNITURA GAS NATURALE</span></div>
    <div class="card-body">
      <div class="row" style="grid-template-columns: 68mm 1fr 72mm;">
        <div class="f"><div class="f-head"><span class="lbl">CODICE PDR</span>${hintHtml('gas_pdr')}</div>${combHtml('gas_pdr', 14, 'Codice PDR', 'digits', 'gas_fornitore_uscente', 'pdr', [4, 8, 12])}</div>
        <div class="f"><div class="f-head"><span class="lbl">FORNITORE USCENTE GAS</span></div>${textHtml('gas_fornitore_uscente', 'Fornitore uscente gas', '', '')}</div>
        <div class="f"><div class="f-head"><span class="lbl">TIPOLOGIA CLIENTE</span></div><div class="chk-box">${chkHtml('gas_dom_res', 'Dom. Res.', exclusiveJs(gTipGrp, 'gas_dom_res'))}${chkHtml('gas_non_res', 'Non Res.', exclusiveJs(gTipGrp, 'gas_non_res'))}${chkHtml('gas_condominiale', 'Condom.', exclusiveJs(gTipGrp, 'gas_condominiale'))}</div></div>
      </div>
      <div class="row" style="grid-template-columns: 2.1fr 0.72fr 0.68fr 0.68fr;">
        <div class="f"><div class="f-head"><span class="lbl">DESTINAZIONE D'USO GAS</span></div><div class="chk-box">${chkHtml('gas_uso_risc', 'Riscald.')}${chkHtml('gas_uso_cottura', 'Cottura')}${chkHtml('gas_uso_acqua', 'Acqua C.')}${chkHtml('gas_uso_tec', 'Tecnol.')}</div></div>
        <div class="f"><div class="f-head"><span class="lbl">CONSUMO (SMC)</span>${hintHtml('gas_consumo_annuo', true)}</div>${textHtml('gas_consumo_annuo', 'Consumo Smc', '', 'num')}</div>
        <div class="f"><div class="f-head"><span class="lbl">SPESA (€)</span>${hintHtml('gas_spesa_annua', true)}</div>${textHtml('gas_spesa_annua', 'Spesa gas', '', 'num')}</div>
        <div class="f"><div class="f-head"><span class="lbl">LETTURA (MC)</span>${hintHtml('gas_lettura', true)}</div>${textHtml('gas_lettura', 'Lettura', '', 'num')}</div>
      </div>
      <div class="row" style="grid-template-columns: 1.1fr 1.1fr 0.75fr 0.85fr;">
        <div class="f"><div class="f-head"><span class="lbl">MATRICOLA CONTATORE</span></div>${textHtml('gas_matricola', 'Matricola', '', '')}</div>
        <div class="f"><div class="f-head"><span class="lbl">DISTRIBUTORE / REMI</span></div>${textHtml('gas_distributore', 'Distributore / REMI', '', '')}</div>
        <div class="f"><div class="f-head"><span class="lbl">COD. REMI / PROF.</span></div>${textHtml('gas_remi', 'REMI', '', '')}</div>
        <div class="f"><div class="f-head"><span class="lbl">MERCATO</span></div><div class="chk-box">${chkHtml('gas_mercato_libero', 'Libero', exclusiveJs(gMerGrp, 'gas_mercato_libero'))}${chkHtml('gas_mercato_vuln', 'Vuln.', exclusiveJs(gMerGrp, 'gas_mercato_vuln'))}</div></div>
      </div>
    </div>
  </div>

  <div class="card">
    <div class="card-hdr"><span class="card-hdr-title">5. PAGAMENTO SDD / BOLLETTA</span></div>
    <div class="card-body">
      <div class="row" style="grid-template-columns: 1.05fr 0.85fr 1.25fr;">
        <div class="f"><div class="f-head"><span class="lbl">PAGAMENTO</span></div><div class="chk-box compact">${chkHtml('pag_sdd', 'SDD (IBAN)', exclusiveJs(pagGrp, 'pag_sdd'))}${chkHtml('pag_bollettino', 'Bollett.', exclusiveJs(pagGrp, 'pag_bollettino'))}</div></div>
        <div class="f"><div class="f-head"><span class="lbl">INVIO BOLLETTA</span></div><div class="chk-box compact">${chkHtml('bolletta_web', 'Web/Email', exclusiveJs(bolGrp, 'bolletta_web'))}${chkHtml('bolletta_cartacea', 'Cartacea', exclusiveJs(bolGrp, 'bolletta_cartacea'))}</div></div>
        <div class="f"><div class="f-head"><span class="lbl">INTESTATARIO C/C</span></div><div class="chk-box compact">${chkHtml('cc_stesso_cliente', 'Stesso', exclusiveJs(ccGrp, 'cc_stesso_cliente', syncCcJs))}${chkHtml('cc_diverso', 'Diverso', exclusiveJs(ccGrp, 'cc_diverso'))}${chkHtml('cc_cointestato', 'Cointest.', exclusiveJs(ccGrp, 'cc_cointestato'))}</div></div>
      </div>
      <div class="row" style="grid-template-columns: 1fr;">
        <div class="f"><div class="f-head"><span class="lbl">CODICE IBAN</span>${hintHtml('iban')}</div>${combHtml('iban', 27, 'Codice IBAN', 'alnum_upper', 'cc_intestatario_nome', 'iban', [4, 8, 12, 16, 20, 24])}</div>
      </div>
      <div class="row" style="grid-template-columns: 1fr 85mm;">
        <div class="f"><div class="f-head"><span class="lbl">INTESTATARIO C/C</span></div>${textHtml('cc_intestatario_nome', 'Intestatario C/C', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">C.F. / P.IVA INTESTATARIO C/C</span>${hintHtml('cc_intestatario_cf')}</div>${combHtml('cc_intestatario_cf', 16, 'CF intestatario', 'alnum_upper', 'cc_intestatario_relazione', 'pivacf', [3, 6, 11, 15])}</div>
      </div>
      <div class="row" style="grid-template-columns: 0.9fr 1.1fr 0.45fr 0.55fr 0.9fr 0.4fr;">
        <div class="f"><div class="f-head"><span class="lbl">RELAZIONE C/C DIVERSO</span></div>${textHtml('cc_intestatario_relazione', 'Relazione intestatario C/C', '', '')}</div>
        <div class="f"><div class="f-head"><span class="lbl">VIA INTESTATARIO C/C</span></div>${textHtml('cc_intestatario_via', 'Via intestatario C/C', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">CIV.</span></div>${textHtml('cc_intestatario_civ', 'Civico intestatario C/C', '', '')}</div>
        <div class="f"><div class="f-head"><span class="lbl">CAP</span></div>${textHtml('cc_intestatario_cap', 'CAP intestatario C/C', 'digits', 'cap')}</div>
        <div class="f"><div class="f-head"><span class="lbl">COMUNE</span></div>${textHtml('cc_intestatario_comune', 'Comune intestatario C/C', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">PROV.</span></div>${textHtml('cc_intestatario_prov', 'Prov. intestatario C/C', 'upper', 'prov')}</div>
      </div>
      <div class="row" style="grid-template-columns: 0.7fr 1fr 1fr 0.8fr;">
        <div class="f"><div class="f-head"><span class="lbl">TIPO DOC. INTEST. C/C</span></div>${textHtml('cc_intestatario_doc_tipo', 'Tipo doc. intestatario C/C', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">N° DOC. INTEST. C/C</span></div>${textHtml('cc_intestatario_doc_num', 'Numero doc. intestatario C/C', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">EMESSO DA</span></div>${textHtml('cc_intestatario_doc_emesso_da', 'Ente emissione doc. intestatario C/C', '', '')}</div>
        <div class="f"><div class="f-head"><span class="lbl">SCADENZA DOC.</span></div>${textHtml('cc_intestatario_doc_scadenza', 'Scadenza doc. intestatario C/C', '', '')}</div>
      </div>
    </div>
  </div>
  <div class="footer-note"><span>${cfg.defaultFooterNote}</span><span>Pag. 1 di 2</span></div>
</div>

<!-- PAGINA 2 PRIVATI: ESTENSIONE MULTIFORNITORE & COMPLIANCE -->
<div class="page">
  <div class="hdr">
    <div class="hdr-left">
      <div class="hdr-ver-row"><span class="hdr-ver">${versionLine(cfg)}</span></div>
      <div class="hdr-badge"><span class="hdr-badge-title long">MODULO PRIVATO — ALLEGATO ESTESO</span></div>
      <span class="hdr-sub">REQUISITI SPECIFICI FORNITORI, DELEGHE, QUALITY CALL &amp; FIRME · PAG. 2/2</span>
    </div>
    <div class="hdr-right">
      <div class="row" style="grid-template-columns: 1fr 1fr;">
        <div class="f"><div class="f-head"><span class="lbl">FORNITORE DESTINAZIONE</span></div>${textHtml('fornitore_destinazione', 'Fornitore destinazione', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">CANALE / CODICE AGENTE P.IVA</span></div>${textHtml('codice_agente', 'Codice Agente / Canale', 'upper', 'upper')}</div>
      </div>
      <div class="f"><div class="f-head"><span class="lbl">PROFILO PRELIEVO GAS 4 CARATTERI (ES. C3E1)</span></div>${textHtml('gas_profilo_prelievo', 'Profilo prelievo Gas', 'alnum_upper', 'alnum_upper')}</div>
    </div>
  </div>

  <div class="card">
    <div class="card-hdr"><span class="card-hdr-title">6. CITTADINANZA, VULNERABILITÀ, TESSERA SANITARIA &amp; 2° INTESTATARIO C/C</span></div>
    <div class="card-body">
      <div class="row" style="grid-template-columns: 0.9fr 1.1fr 47mm;">
        <div class="f"><div class="f-head"><span class="lbl">CITTADINANZA / NAZIONALITÀ</span></div>${textHtml('cittadinanza', 'Cittadinanza', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">N° PERMESSO DI SOGGIORNO (EXTRA-UE)</span></div>${textHtml('permesso_soggiorno_num', 'Permesso soggiorno', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">SCAD. PERMESSO</span>${hintHtml('permesso_scad_aaaa', true)}</div>${dateCombHtml('permesso_scad', 'Scadenza permesso', 'cc_secondo_nome')}</div>
      </div>
      <div class="row" style="grid-template-columns: 1fr 1fr 1fr;">
        <div class="f"><div class="f-head"><span class="lbl">TESSERA SANITARIA</span></div><div class="chk-box compact">${chkHtml('tessera_sanitaria_si', 'Tessera Sanitaria / CF allegata')}</div></div>
        <div class="f"><div class="f-head"><span class="lbl">CLIENTE VULNERABILE</span></div><div class="chk-box compact">${chkHtml('vulnerabile_si', 'Over 75 / Disabilità / Disagio')}</div></div>
        <div class="f"><div class="f-head"><span class="lbl">BONUS SOCIALE ATTIVO</span></div><div class="chk-box compact">${chkHtml('bonus_sociale_si', 'Titolare Bonus Sociale')}</div></div>
      </div>
      <div class="row" style="grid-template-columns: 1fr 85mm;">
        <div class="f"><div class="f-head"><span class="lbl">2° INTESTATARIO C/C COINTESTATO</span></div>${textHtml('cc_secondo_nome', 'Secondo intestatario C/C', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">C.F. 2° INTESTATARIO C/C</span>${hintHtml('cc_secondo_cf')}</div>${combHtml('cc_secondo_cf', 16, 'CF secondo intestatario', 'alnum_upper', 'delegato_nome', 'cf', [3, 6, 11, 15])}</div>
      </div>
    </div>
  </div>

  <div class="card">
    <div class="card-hdr"><span class="card-hdr-title">7. DELEGATO OVER 80 / TUTORE LEGALE</span>${chkHtml('delegato_si', 'Presenza Delegato / Tutore')}</div>
    <div class="card-body">
      <div class="row" style="grid-template-columns: 1fr 85mm;">
        <div class="f"><div class="f-head"><span class="lbl">COGNOME E NOME DELEGATO / TUTORE</span></div>${textHtml('delegato_nome', 'Nome delegato', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">CODICE FISCALE DELEGATO</span>${hintHtml('delegato_cf')}</div>${combHtml('delegato_cf', 16, 'CF delegato', 'alnum_upper', 'delegato_relazione', 'cf', [3, 6, 11, 15])}</div>
      </div>
      <div class="row" style="grid-template-columns: 1fr 1fr;">
        <div class="f"><div class="f-head"><span class="lbl">GRADO PARENTELA / QUALIFICA TUTORE</span></div>${textHtml('delegato_relazione', 'Relazione parentale', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">N° DOCUMENTO DELEGATO (ALLEGARE COPIA)</span></div>${textHtml('delegato_doc_num', 'Documento delegato', 'upper', 'upper')}</div>
      </div>
    </div>
  </div>

  <div class="card">
    <div class="card-hdr"><span class="card-hdr-title">8. INDIRIZZO DI FATTURAZIONE (SE DIVERSO DA RESIDENZA)</span>${chkHtml('fatturazione_diversa', 'Indirizzo fatturazione diverso')}</div>
    <div class="card-body">
      <div class="row" style="grid-template-columns: 1fr 16mm 25mm 46mm 13mm;">
        <div class="f"><div class="f-head"><span class="lbl">VIA / PIAZZA FATTURAZIONE</span></div>${textHtml('fatt_via', 'Via fatturazione', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">N° CIV.</span></div>${textHtml('fatt_civ', 'Civico fatturazione', '', '')}</div>
        <div class="f"><div class="f-head"><span class="lbl">CAP</span>${hintHtml('fatt_cap', true)}</div>${combHtml('fatt_cap', 5, 'CAP fatturazione', 'digits', 'fatt_comune', 'cap')}</div>
        <div class="f"><div class="f-head"><span class="lbl">COMUNE FATTURAZIONE</span></div>${textHtml('fatt_comune', 'Comune fatturazione', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">PROV.</span>${hintHtml('fatt_prov', true)}</div>${combHtml('fatt_prov', 2, 'Provincia fatturazione', 'alpha_upper', 'fascia_oraria_qc', 'prov')}</div>
      </div>
    </div>
  </div>

  <div class="card">
    <div class="card-hdr"><span class="card-hdr-title">9. QUALITY CALL, MODALITÀ CONTATTO, CONSENSI &amp; NOTE</span></div>
    <div class="card-body">
      <div class="row" style="grid-template-columns: 0.9fr 1.6fr;">
        <div class="f"><div class="f-head"><span class="lbl">FASCIA ORARIA PREFERITA QC</span></div>${textHtml('fascia_oraria_qc', 'Fascia oraria QC', '', '')}</div>
        <div class="f"><div class="f-head"><span class="lbl">MODALITÀ CONTATTO</span></div><div class="chk-box compact">${chkHtml('contatto_appuntamento', 'Appuntamento', exclusiveJs(contattoGrp, 'contatto_appuntamento'))}${chkHtml('contatto_porta', 'Porta a Porta', exclusiveJs(contattoGrp, 'contatto_porta'))}${chkHtml('contatto_cliente', 'Contatto Cliente', exclusiveJs(contattoGrp, 'contatto_cliente'))}</div></div>
      </div>
      <div class="row" style="grid-template-columns: 1fr;">
        <div class="f"><div class="f-head"><span class="lbl">CONSENSI PRIVACY &amp; DIRITTO DI RIPENSAMENTO</span></div><div class="chk-box compact">${chkHtml('consenso_privacy', 'Privacy Contrattuale (OBBLIGATORIO)')}${chkHtml('consenso_marketing', 'Marketing Fornitore')}${chkHtml('consenso_profilazione', 'Profilazione')}${chkHtml('consenso_terzi', 'Terzi')}${chkHtml('rinuncia_ripensamento', 'Richiesta di esecuzione anticipata')}</div></div>
      </div>
      <div class="row" style="grid-template-columns: 1fr;">
        <div class="f"><div class="f-head"><span class="lbl">NOTE / ANNOTAZIONI PRATICA</span></div><div class="box note" data-field="note" data-type="multiline" data-tu="Note"></div></div>
      </div>
    </div>
  </div>

  <div class="card">
    <div class="card-hdr"><span class="card-hdr-title">10. SOTTOSCRIZIONE E FIRME (CONFORMI AL DOCUMENTO D'IDENTITÀ)</span></div>
    <div class="card-body">
      <div class="row" style="grid-template-columns: 0.85fr 1.1fr 1.1fr;">
        <div class="f"><div class="f-head"><span class="lbl">LUOGO E DATA FIRMA</span></div>${textHtml('firma_luogo_data', 'Luogo e data firma', '', '')}</div>
        <div class="f"><div class="f-head"><span class="lbl">FIRMA INTESTATARIO CONTRATTO</span></div><div class="box sig"></div></div>
        <div class="f"><div class="f-head"><span class="lbl">FIRMA DELEGATO / INTESTATARIO C/C DIVERSO</span></div><div class="box sig"></div></div>
      </div>
    </div>
  </div>
  <div class="footer-note"><span>${cfg.defaultFooterNote}</span><span>Pag. 2 di 2</span></div>
</div>
${measureScript()}
</body></html>`;
}

function buildBusinessHtml(cfg) {
  const opGrp = ['op_switch', 'op_voltura', 'op_subentro', 'op_prima_att'];
  const fgGrp = ['fg_ditta_ind', 'fg_srl_spa', 'fg_snc_sas', 'fg_condominio', 'fg_ass_ente'];
  const accGrp = ['accise_si', 'accise_no'];
  const ivaGrp = ['iva_ordinaria', 'iva_agevolata', 'iva_esente'];
  const qualGrp = ['qual_legale_rapp', 'qual_titolare', 'qual_amm_procur'];
  const rappSexGrp = ['rapp_sesso_m', 'rapp_sesso_f'];
  const rappDocGrp = ['rapp_doc_ci', 'rapp_doc_patente', 'rapp_doc_passaporto'];
  const titGrp = ['titolo_proprieta', 'titolo_locazione', 'titolo_comodato'];
  const lUtGrp = ['luce_utenza_bta', 'luce_utenza_cond'];
  const lTenGrp = ['luce_bt_230', 'luce_bt_400', 'luce_mt'];
  const lFasGrp = ['luce_monofase', 'luce_trifase'];
  const lMerGrp = ['luce_mercato_libero', 'luce_mercato_stg'];
  const gUtGrp = ['gas_utenza_comm', 'gas_utenza_ind', 'gas_utenza_cond'];
  const pagGrp = ['pag_sdd', 'pag_bollettino'];
  const condGrp = ['condominio_con_amm', 'condominio_senza_amm'];
  const ccTipoGrp = ['cc_azienda_societa', 'cc_ditta_pf', 'cc_diverso', 'cc_cointestato'];
  const contattoGrp = ['contatto_appuntamento', 'contatto_porta', 'contatto_cliente'];

  const copySedeJs = `if(event.target.value!=='Off'){['via','civ','cap','comune','prov'].forEach(function(k){var s=this.getField('sede_legale_'+k),d=this.getField('sede_forn_'+k);if(s&&d)d.value=s.value;},this);}`;

  return `<!DOCTYPE html><html lang="it"><head><meta charset="UTF-8"><title>Modulo Aziendale Luce &amp; Gas (v${cfg.versionLabel})</title>
<style>${sharedCss(true)}</style></head><body>
<div class="page">
  <div class="hdr">
    <div class="hdr-left">
      <div class="hdr-ver-row"><span class="hdr-ver">${versionLine(cfg)}</span></div>
      <div class="hdr-badge"><span class="hdr-badge-title medium">MODULO AZIENDE / P.IVA</span></div>
      <span class="hdr-sub">${cfg.subtitle} · PAG. 1/2</span>
    </div>
    <div class="hdr-right">
      <div class="hdr-top-row">
        <div class="f">
          <div class="f-head"><span class="lbl">MESE / ANNO</span>${hintHtml('mese_anno_mm', true)}</div>
          <div class="ma-row">${combHtml('mese_anno_mm', 2, 'Mese', 'digits', 'mese_anno_aaaa', 'mm')}<span class="slash">/</span>${combHtml('mese_anno_aaaa', 4, 'Anno', 'digits', 'data_gg', 'aaaa')}</div>
        </div>
        <div class="f">
          <div class="f-head"><span class="lbl">DATA COMPILAZIONE</span>${hintHtml('data_aaaa')}</div>
          ${dateCombHtml('data', 'Data', 'offerta_tariffa')}
        </div>
      </div>
      <div class="f"><div class="f-head"><span class="lbl">OFFERTA / TARIFFA / CTE</span></div>${textHtml('offerta_tariffa', 'Offerta / Tariffa', '', '')}</div>
    </div>
  </div>

  <div class="strip">
    <div class="strip-group"><span class="strip-lbl">FORNITURA:</span>${chkHtml('fornitura_luce', 'Luce')}${chkHtml('fornitura_gas', 'Gas')}</div>
    <div class="strip-sep"></div>
    <div class="strip-group"><span class="strip-lbl">OPERAZIONE:</span>${chkHtml('op_switch', 'Switch', exclusiveJs(opGrp, 'op_switch'))}${chkHtml('op_voltura', 'Voltura', exclusiveJs(opGrp, 'op_voltura'))}${chkHtml('op_subentro', 'Subentro', exclusiveJs(opGrp, 'op_subentro'))}${chkHtml('op_prima_att', 'Prima Attiv.', exclusiveJs(opGrp, 'op_prima_att'))}</div>
  </div>

  <div class="card">
    <div class="card-hdr"><span class="card-hdr-title">1. DATI AZIENDA, CONTATTI E FATTURAZIONE ELETTRONICA</span></div>
    <div class="card-body">
      <div class="row" style="grid-template-columns: 0.94fr 1.24fr;">
        <div class="f"><div class="f-head"><span class="lbl">RAGIONE SOCIALE / DENOMINAZIONE</span></div>${textHtml('ragione_sociale', 'Ragione Sociale', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">FORMA GIURIDICA</span></div><div class="chk-box">${chkHtml('fg_ditta_ind', 'Ditta Ind.', exclusiveJs(fgGrp, 'fg_ditta_ind'))}${chkHtml('fg_srl_spa', 'SRL/SPA', exclusiveJs(fgGrp, 'fg_srl_spa'))}${chkHtml('fg_snc_sas', 'SNC/SAS', exclusiveJs(fgGrp, 'fg_snc_sas'))}${chkHtml('fg_condominio', 'Condom.', exclusiveJs(fgGrp, 'fg_condominio'))}${chkHtml('fg_ass_ente', 'Ass./Ente', exclusiveJs(fgGrp, 'fg_ass_ente'))}</div></div>
      </div>
      <div class="row" style="grid-template-columns: 1.16fr 1.12fr 0.66fr 0.82fr;">
        <div class="f"><div class="f-head"><span class="lbl">PARTITA IVA</span>${hintHtml('partita_iva')}</div>${combHtml('partita_iva', 11, 'Partita IVA', 'digits', 'cf_azienda', 'piva', [4, 8])}</div>
        <div class="f"><div class="f-head"><span class="lbl">C.F. AZIENDA</span>${hintHtml('cf_azienda')}</div>${textHtml('cf_azienda', 'CF azienda', 'alnum_upper', 'pivacf')}</div>
        <div class="f"><div class="f-head"><span class="lbl">CODICE ATECO</span>${hintHtml('codice_ateco', true)}</div>${textHtml('codice_ateco', 'ATECO', '', 'ateco')}</div>
        <div class="f"><div class="f-head"><span class="lbl">CODICE SDI</span>${hintHtml('codice_sdi', true)}</div>${combHtml('codice_sdi', 7, 'Codice SDI', 'alnum_upper', 'pec_aziendale', 'sdi', [3])}</div>
      </div>
      <div class="row" style="grid-template-columns: 1fr 1fr;">
        <div class="f"><div class="f-head"><span class="lbl">PEC AZIENDALE</span>${hintHtml('pec_aziendale')}</div>${textHtml('pec_aziendale', 'PEC aziendale', '', 'email')}</div>
        <div class="f"><div class="f-head"><span class="lbl">E-MAIL NON PEC (AMMINISTRAZIONE / BOLLETTE)</span>${hintHtml('email_amm')}</div>${textHtml('email_amm', 'E-mail amministrazione', '', 'email')}</div>
      </div>
      <div class="row" style="grid-template-columns: 0.95fr 1.72fr 0.68fr;">
        <div class="f"><div class="f-head"><span class="lbl">TEL. FISSO AZIENDALE</span>${hintHtml('tel_aziendale')}</div>${textHtml('tel_aziendale', 'Telefono aziendale', '', 'phone')}</div>
        <div class="f"><div class="f-head"><span class="lbl">REFERENTE OPERATIVO / QUALITY CALL</span></div>${textHtml('referente_operativo', 'Referente operativo', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">ACCISE AGEVOLATE</span></div><div class="chk-box">${chkHtml('accise_si', 'Sì', exclusiveJs(accGrp, 'accise_si'))}${chkHtml('accise_no', 'No', exclusiveJs(accGrp, 'accise_no'))}</div></div>
      </div>
      <div class="row" style="grid-template-columns: 1fr;">
        <div class="f"><div class="f-head"><span class="lbl">REGIME IVA</span></div><div class="chk-box compact">${chkHtml('iva_ordinaria', 'Ordinaria 22%', exclusiveJs(ivaGrp, 'iva_ordinaria'))}${chkHtml('iva_agevolata', 'Agevolata 10% (Manifatturiero / Agricolo / Condomini)', exclusiveJs(ivaGrp, 'iva_agevolata'))}${chkHtml('iva_esente', 'Esente / Art. 8', exclusiveJs(ivaGrp, 'iva_esente'))}</div></div>
      </div>
    </div>
  </div>

  <div class="card">
    <div class="card-hdr"><span class="card-hdr-title">2. LEGALE RAPPRESENTANTE / TITOLARE / AMMINISTRATORE</span></div>
    <div class="card-body">
      <div class="row" style="grid-template-columns: 1fr 1fr 22mm 68mm;">
        <div class="f"><div class="f-head"><span class="lbl">COGNOME</span></div>${textHtml('rapp_cognome', 'Cognome', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">NOME</span></div>${textHtml('rapp_nome', 'Nome', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">SESSO</span></div><div class="chk-box">${chkHtml('rapp_sesso_m', 'M', exclusiveJs(rappSexGrp, 'rapp_sesso_m'))}${chkHtml('rapp_sesso_f', 'F', exclusiveJs(rappSexGrp, 'rapp_sesso_f'))}</div></div>
        <div class="f"><div class="f-head"><span class="lbl">QUALIFICA</span></div><div class="chk-box">${chkHtml('qual_legale_rapp', 'Leg. Rapp.', exclusiveJs(qualGrp, 'qual_legale_rapp'))}${chkHtml('qual_titolare', 'Titolare', exclusiveJs(qualGrp, 'qual_titolare'))}${chkHtml('qual_amm_procur', 'Amm./Proc.', exclusiveJs(qualGrp, 'qual_amm_procur'))}</div></div>
      </div>
      <div class="row" style="grid-template-columns: 1fr 13mm 47mm 85mm;">
        <div class="f"><div class="f-head"><span class="lbl">NATO/A A</span></div>${textHtml('rapp_luogo_nascita', 'Comune nascita', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">PROV.</span>${hintHtml('rapp_prov_nascita', true)}</div>${combHtml('rapp_prov_nascita', 2, 'Provincia nascita', 'alpha_upper', 'rapp_nascita_gg', 'prov')}</div>
        <div class="f"><div class="f-head"><span class="lbl">DATA NASCITA</span>${hintHtml('rapp_nascita_aaaa', true)}</div>${dateCombHtml('rapp_nascita', 'Data nascita', 'rapp_cf')}</div>
        <div class="f"><div class="f-head"><span class="lbl">CODICE FISCALE</span>${hintHtml('rapp_cf')}</div>${combHtml('rapp_cf', 16, 'CF rappresentante', 'alnum_upper', 'rapp_cellulare', 'cf_rapp', [3, 6, 11, 15])}</div>
      </div>
      <div class="row" style="grid-template-columns: 1.0fr 1.35fr 1.15fr;">
        <div class="f"><div class="f-head"><span class="lbl">CELLULARE (QC / OTP)</span>${hintHtml('rapp_cellulare')}</div>${textHtml('rapp_cellulare', 'Cellulare', '', 'phone')}</div>
        <div class="f"><div class="f-head"><span class="lbl">DOCUMENTO D'IDENTITÀ</span></div><div class="chk-box">${chkHtml('rapp_doc_ci', 'C.I. / CIE', exclusiveJs(rappDocGrp, 'rapp_doc_ci'))}${chkHtml('rapp_doc_patente', 'Patente', exclusiveJs(rappDocGrp, 'rapp_doc_patente'))}${chkHtml('rapp_doc_passaporto', 'Passap.', exclusiveJs(rappDocGrp, 'rapp_doc_passaporto'))}</div></div>
        <div class="f"><div class="f-head"><span class="lbl">N° DOCUMENTO</span></div>${textHtml('rapp_num_doc', 'Numero documento', 'upper', 'upper')}</div>
      </div>
      <div class="row" style="grid-template-columns: 1fr 47mm 47mm;">
        <div class="f"><div class="f-head"><span class="lbl">EMESSO DA</span></div>${textHtml('rapp_emesso_da', 'Emesso da', '', '')}</div>
        <div class="f"><div class="f-head"><span class="lbl">DATA RILASCIO</span>${hintHtml('rapp_rilascio_aaaa', true)}</div>${dateCombHtml('rapp_rilascio', 'Data rilascio', 'rapp_scadenza_gg')}</div>
        <div class="f"><div class="f-head"><span class="lbl">DATA SCADENZA</span>${hintHtml('rapp_scadenza_aaaa', true)}</div>${dateCombHtml('rapp_scadenza', 'Data scadenza', 'rapp_res_via')}</div>
      </div>
      <div class="row" style="grid-template-columns: 1fr 16mm 25mm 46mm 13mm;">
        <div class="f"><div class="f-head"><span class="lbl">RESIDENZA DEL RAPPRESENTANTE (VIA / PIAZZA)</span></div>${textHtml('rapp_res_via', 'Residenza rappresentante via', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">N° CIV.</span></div>${textHtml('rapp_res_civ', 'Civico residenza rappresentante', '', '')}</div>
        <div class="f"><div class="f-head"><span class="lbl">CAP</span>${hintHtml('rapp_res_cap', true)}</div>${combHtml('rapp_res_cap', 5, 'CAP residenza rappresentante', 'digits', 'rapp_res_comune', 'cap')}</div>
        <div class="f"><div class="f-head"><span class="lbl">COMUNE</span></div>${textHtml('rapp_res_comune', 'Comune residenza rappresentante', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">PROV.</span>${hintHtml('rapp_res_prov', true)}</div>${combHtml('rapp_res_prov', 2, 'Provincia residenza rappresentante', 'alpha_upper', 'sede_legale_via', 'prov')}</div>
      </div>
    </div>
  </div>

  <div class="card">
    <div class="card-hdr"><span class="card-hdr-title">3. SEDE LEGALE, FORNITURA E CATASTO</span>${chkHtml('sede_forn_uguale', 'Sede fornitura come Sede Legale', copySedeJs)}</div>
    <div class="card-body">
      <div class="row" style="grid-template-columns: 1fr 16mm 25mm 46mm 13mm;">
        <div class="f"><div class="f-head"><span class="lbl">SEDE LEGALE (VIA / PIAZZA)</span></div>${textHtml('sede_legale_via', 'Sede legale via', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">N° CIV.</span></div>${textHtml('sede_legale_civ', 'Civico sede legale', '', 'sync')}</div>
        <div class="f"><div class="f-head"><span class="lbl">CAP</span>${hintHtml('sede_legale_cap', true)}</div>${combHtml('sede_legale_cap', 5, 'CAP sede legale', 'digits', 'sede_legale_comune', 'cap')}</div>
        <div class="f"><div class="f-head"><span class="lbl">COMUNE</span></div>${textHtml('sede_legale_comune', 'Comune sede legale', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">PROV.</span>${hintHtml('sede_legale_prov', true)}</div>${combHtml('sede_legale_prov', 2, 'Provincia sede legale', 'alpha_upper', 'sede_forn_via', 'prov')}</div>
      </div>
      <div class="row" style="grid-template-columns: 1fr 16mm 25mm 46mm 13mm;">
        <div class="f"><div class="f-head"><span class="lbl">INDIRIZZO FORNITURA / SEDE OPERATIVA</span></div>${textHtml('sede_forn_via', 'Indirizzo fornitura', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">N° CIV.</span></div>${textHtml('sede_forn_civ', 'Civico fornitura', '', '')}</div>
        <div class="f"><div class="f-head"><span class="lbl">CAP</span>${hintHtml('sede_forn_cap', true)}</div>${combHtml('sede_forn_cap', 5, 'CAP fornitura', 'digits', 'sede_forn_comune', 'cap')}</div>
        <div class="f"><div class="f-head"><span class="lbl">COMUNE</span></div>${textHtml('sede_forn_comune', 'Comune fornitura', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">PROV.</span>${hintHtml('sede_forn_prov', true)}</div>${combHtml('sede_forn_prov', 2, 'Provincia fornitura', 'alpha_upper', 'catasto_fg', 'prov')}</div>
      </div>
      <div class="row" style="grid-template-columns: 1.48fr 0.94fr 1.04fr 1.22fr;">
        <div class="f"><div class="f-head"><span class="lbl">TITOLO IMMOBILE</span></div><div class="chk-box">${chkHtml('titolo_proprieta', 'Proprietà', exclusiveJs(titGrp, 'titolo_proprieta'))}${chkHtml('titolo_locazione', 'Locazione', exclusiveJs(titGrp, 'titolo_locazione'))}${chkHtml('titolo_comodato', 'Comod./Leas.', exclusiveJs(titGrp, 'titolo_comodato'))}</div></div>
        <div class="f"><div class="f-head"><span class="lbl">CATASTO (FG / PART / SUB)</span></div><div class="catasto-row">${textHtml('catasto_fg', 'Foglio', '', '')}<span class="slash">/</span>${textHtml('catasto_part', 'Particella', '', '')}<span class="slash">/</span>${textHtml('catasto_sub', 'Subalterno', '', '')}</div></div>
        <div class="f"><div class="f-head"><span class="lbl">PRECEDENTE INTESTATARIO</span></div>${textHtml('voltura_prec_intestatario', 'Precedente intestatario', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">P.IVA / C.F. USCENTE</span>${hintHtml('voltura_piva_cf_uscente')}</div>${textHtml('voltura_piva_cf_uscente', 'P.IVA/CF uscente', 'alnum_upper', 'pivacf')}</div>
      </div>
    </div>
  </div>

  <div class="card">
    <div class="card-hdr"><span class="card-hdr-title">4. FORNITURA LUCE &amp; GAS BUSINESS</span></div>
    <div class="card-body">
      <div class="row" style="grid-template-columns: 72mm 1fr 56mm;">
        <div class="f"><div class="f-head"><span class="lbl">CODICE POD</span>${hintHtml('luce_pod')}</div>${combHtml('luce_pod', 15, 'Codice POD', 'alnum_upper', 'luce_fornitore_uscente', 'pod', [2, 5, 6, 14])}</div>
        <div class="f"><div class="f-head"><span class="lbl">FORNITORE USCENTE LUCE</span></div>${textHtml('luce_fornitore_uscente', 'Fornitore uscente luce', '', '')}</div>
        <div class="f"><div class="f-head"><span class="lbl">TIPOLOGIA UTENZA</span></div><div class="chk-box">${chkHtml('luce_utenza_bta', 'BTA/Altri Usi', exclusiveJs(lUtGrp, 'luce_utenza_bta'))}${chkHtml('luce_utenza_cond', 'Condom.', exclusiveJs(lUtGrp, 'luce_utenza_cond'))}</div></div>
      </div>
      <div class="row" style="grid-template-columns: 0.72fr 0.72fr 0.96fr 0.84fr 1.48fr;">
        <div class="f"><div class="f-head"><span class="lbl">POT. IMP. (KW)</span>${hintHtml('luce_pot_imp', true)}</div>${textHtml('luce_pot_imp', 'Pot. impegnata', '', 'num')}</div>
        <div class="f"><div class="f-head"><span class="lbl">POT. DISP. (KW)</span>${hintHtml('luce_pot_disp', true)}</div>${textHtml('luce_pot_disp', 'Pot. disponibile', '', 'num')}</div>
        <div class="f"><div class="f-head"><span class="lbl">CONSUMO (KWH/A)</span>${hintHtml('luce_consumo_annuo', true)}</div>${textHtml('luce_consumo_annuo', 'Consumo kWh', '', 'num')}</div>
        <div class="f"><div class="f-head"><span class="lbl">SPESA (€)</span>${hintHtml('luce_spesa_annua', true)}</div>${textHtml('luce_spesa_annua', 'Spesa luce', '', 'num')}</div>
        <div class="f"><div class="f-head"><span class="lbl">DISTRIBUTORE LOCALE LUCE</span></div>${textHtml('luce_distributore', 'Distributore luce', '', '')}</div>
      </div>
      <div class="row" style="grid-template-columns: 1.25fr 0.9fr 1.0fr;">
        <div class="f"><div class="f-head"><span class="lbl">TENSIONE</span></div><div class="chk-box compact">${chkHtml('luce_bt_230', 'BT 230V', exclusiveJs(lTenGrp, 'luce_bt_230'))}${chkHtml('luce_bt_400', 'BT 400V', exclusiveJs(lTenGrp, 'luce_bt_400'))}${chkHtml('luce_mt', 'MT', exclusiveJs(lTenGrp, 'luce_mt'))}</div></div>
        <div class="f"><div class="f-head"><span class="lbl">FASI</span></div><div class="chk-box compact">${chkHtml('luce_monofase', 'Monof.', exclusiveJs(lFasGrp, 'luce_monofase'))}${chkHtml('luce_trifase', 'Trif.', exclusiveJs(lFasGrp, 'luce_trifase'))}</div></div>
        <div class="f"><div class="f-head"><span class="lbl">MERCATO</span></div><div class="chk-box compact">${chkHtml('luce_mercato_libero', 'Libero', exclusiveJs(lMerGrp, 'luce_mercato_libero'))}${chkHtml('luce_mercato_stg', 'STG/Tutela', exclusiveJs(lMerGrp, 'luce_mercato_stg'))}</div></div>
      </div>
      <div class="row" style="grid-template-columns: 68mm 1fr 76mm;">
        <div class="f"><div class="f-head"><span class="lbl">CODICE PDR</span>${hintHtml('gas_pdr')}</div>${combHtml('gas_pdr', 14, 'Codice PDR', 'digits', 'gas_fornitore_uscente', 'pdr', [4, 8, 12])}</div>
        <div class="f"><div class="f-head"><span class="lbl">FORNITORE USCENTE GAS</span></div>${textHtml('gas_fornitore_uscente', 'Fornitore uscente gas', '', '')}</div>
        <div class="f"><div class="f-head"><span class="lbl">TIPOLOGIA UTENZA GAS</span></div><div class="chk-box">${chkHtml('gas_utenza_comm', 'Comm.', exclusiveJs(gUtGrp, 'gas_utenza_comm'))}${chkHtml('gas_utenza_ind', 'Ind./Art.', exclusiveJs(gUtGrp, 'gas_utenza_ind'))}${chkHtml('gas_utenza_cond', 'Condom.', exclusiveJs(gUtGrp, 'gas_utenza_cond'))}</div></div>
      </div>
      <div class="row" style="grid-template-columns: 2.35fr 0.78fr 0.72fr;">
        <div class="f"><div class="f-head"><span class="lbl">DESTINAZIONE D'USO GAS</span></div><div class="chk-box">${chkHtml('gas_uso_risc', 'Riscald.')}${chkHtml('gas_uso_cottura', 'Cottura/Rist.')}${chkHtml('gas_uso_acqua', 'Acqua C.')}${chkHtml('gas_uso_proc', 'Proc. Prod.')}</div></div>
        <div class="f"><div class="f-head"><span class="lbl">CONSUMO (SMC)</span>${hintHtml('gas_consumo_annuo', true)}</div>${textHtml('gas_consumo_annuo', 'Consumo Smc', '', 'num')}</div>
        <div class="f"><div class="f-head"><span class="lbl">SPESA (€)</span>${hintHtml('gas_spesa_annua', true)}</div>${textHtml('gas_spesa_annua', 'Spesa gas', '', 'num')}</div>
      </div>
      <div class="row" style="grid-template-columns: 1.05fr 0.72fr 1.45fr 0.76fr;">
        <div class="f"><div class="f-head"><span class="lbl">MATRICOLA GAS</span></div>${textHtml('gas_matricola', 'Matricola', '', '')}</div>
        <div class="f"><div class="f-head"><span class="lbl">CLASSE/CALIBRO</span></div>${textHtml('gas_classe_calibro', 'Classe/Calibro', '', '')}</div>
        <div class="f"><div class="f-head"><span class="lbl">DISTRIBUTORE / CODICE REMI</span></div>${textHtml('gas_distributore_remi', 'Distributore/REMI', '', '')}</div>
        <div class="f"><div class="f-head"><span class="lbl">LETTURA (MC)</span>${hintHtml('gas_lettura', true)}</div>${textHtml('gas_lettura', 'Lettura', '', 'num')}</div>
      </div>
    </div>
  </div>

  <div class="card">
    <div class="card-hdr"><span class="card-hdr-title">5. PAGAMENTO SDD / IBAN AZIENDALE</span></div>
    <div class="card-body">
      <div class="row" style="grid-template-columns: 1.35fr 1fr;">
        <div class="f"><div class="f-head"><span class="lbl">MODALITÀ DI PAGAMENTO</span></div><div class="chk-box compact">${chkHtml('pag_sdd', 'Addebito SDD (B2B/Core)', exclusiveJs(pagGrp, 'pag_sdd'))}${chkHtml('pag_bollettino', 'Bollettino', exclusiveJs(pagGrp, 'pag_bollettino'))}</div></div>
        <div class="f"><div class="f-head"><span class="lbl">COPIA CORTESIA BOLLETTA</span></div><div class="chk-box compact">${chkHtml('bolletta_solo_sdi', 'Solo SDI')}${chkHtml('bolletta_web', 'Copia Web Email')}</div></div>
      </div>
      <div class="row" style="grid-template-columns: 1fr;">
        <div class="f"><div class="f-head"><span class="lbl">CODICE IBAN AZIENDALE</span>${hintHtml('iban_aziendale')}</div>${combHtml('iban_aziendale', 27, 'Codice IBAN aziendale', 'alnum_upper', 'note', 'iban', [4, 8, 12, 16, 20, 24])}</div>
      </div>
    </div>
  </div>
  <div class="footer-note"><span>${cfg.defaultFooterNote}</span><span>Pag. 1 di 2</span></div>
</div>

<!-- PAGINA 2 BUSINESS: ESTENSIONE MULTIFORNITORE, CONDOMINI, VISURA & FIRME -->
<div class="page">
  <div class="hdr">
    <div class="hdr-left">
      <div class="hdr-ver-row"><span class="hdr-ver">${versionLine(cfg)}</span></div>
      <div class="hdr-badge"><span class="hdr-badge-title long">MODULO AZIENDE — ALLEGATO ESTESO</span></div>
      <span class="hdr-sub">VISURA, CONDOMINI, COMPLIANCE MULTIFORNITORE &amp; FIRME · PAG. 2/2</span>
    </div>
    <div class="hdr-right">
      <div class="row" style="grid-template-columns: 1fr 1fr;">
        <div class="f"><div class="f-head"><span class="lbl">FORNITORE DESTINAZIONE</span></div>${textHtml('fornitore_destinazione', 'Fornitore destinazione', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">CANALE / CODICE AGENTE P.IVA</span></div>${textHtml('codice_agente', 'Codice Agente / Canale', 'upper', 'upper')}</div>
      </div>
      <div class="f"><div class="f-head"><span class="lbl">PROFILO PRELIEVO GAS 4 CARATTERI (ES. T1E1)</span></div>${textHtml('gas_profilo_prelievo', 'Profilo prelievo Gas', 'alnum_upper', 'alnum_upper')}</div>
    </div>
  </div>

  <div class="card">
    <div class="card-hdr"><span class="card-hdr-title">6. VISURA CAMERALE, TIMBRO, REFERENTE QC &amp; INTESTAZIONE C/C</span></div>
    <div class="card-body">
      <div class="row" style="grid-template-columns: 47mm 1fr 1fr;">
        <div class="f"><div class="f-head"><span class="lbl">DATA VISURA (&lt;4/6 MESI)</span>${hintHtml('visura_aaaa', true)}</div>${dateCombHtml('visura', 'Data visura', 'rea_number')}</div>
        <div class="f"><div class="f-head"><span class="lbl">N° REA / CCIAA</span></div>${textHtml('rea_number', 'REA/CCIAA', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">TIMBRO &amp; REFERENTE</span></div><div class="chk-box compact">${chkHtml('timbro_disponibile', 'Timbro Disp.')}${chkHtml('referente_in_visura', 'Ref. in Visura')}</div></div>
      </div>
      <div class="row" style="grid-template-columns: 1fr;">
        <div class="f"><div class="f-head"><span class="lbl">INTESTAZIONE C/C</span></div><div class="chk-box compact">${chkHtml('cc_azienda_societa', 'Società', exclusiveJs(ccTipoGrp, 'cc_azienda_societa'))}${chkHtml('cc_ditta_pf', 'Titolare Ditta', exclusiveJs(ccTipoGrp, 'cc_ditta_pf'))}${chkHtml('cc_diverso', 'Diverso', exclusiveJs(ccTipoGrp, 'cc_diverso'))}${chkHtml('cc_cointestato', 'Cointest.', exclusiveJs(ccTipoGrp, 'cc_cointestato'))}</div></div>
      </div>
      <div class="row" style="grid-template-columns: 1fr 85mm;">
        <div class="f"><div class="f-head"><span class="lbl">INTESTATARIO C/C DIVERSO / COINTESTATARIO</span></div>${textHtml('cc_intestatario_nome', 'Intestatario C/C diverso', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">C.F. / P.IVA INTESTATARIO C/C</span>${hintHtml('cc_intestatario_cf')}</div>${textHtml('cc_intestatario_cf', 'CF/P.IVA intestatario C/C', 'alnum_upper', 'pivacf')}</div>
      </div>
      <div class="row" style="grid-template-columns: 0.9fr 1.1fr 0.45fr 0.55fr 0.9fr 0.4fr;">
        <div class="f"><div class="f-head"><span class="lbl">RELAZIONE / QUALIFICA</span></div>${textHtml('cc_intestatario_relazione', 'Relazione intestatario C/C', '', '')}</div>
        <div class="f"><div class="f-head"><span class="lbl">VIA INTESTATARIO C/C</span></div>${textHtml('cc_intestatario_via', 'Via intestatario C/C', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">CIV.</span></div>${textHtml('cc_intestatario_civ', 'Civico intestatario C/C', '', '')}</div>
        <div class="f"><div class="f-head"><span class="lbl">CAP</span></div>${textHtml('cc_intestatario_cap', 'CAP intestatario C/C', 'digits', 'cap')}</div>
        <div class="f"><div class="f-head"><span class="lbl">COMUNE</span></div>${textHtml('cc_intestatario_comune', 'Comune intestatario C/C', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">PROV.</span></div>${textHtml('cc_intestatario_prov', 'Prov. intestatario C/C', 'upper', 'prov')}</div>
      </div>
      <div class="row" style="grid-template-columns: 0.7fr 1fr 1fr 0.8fr;">
        <div class="f"><div class="f-head"><span class="lbl">TIPO DOC. INTEST. C/C</span></div>${textHtml('cc_intestatario_doc_tipo', 'Tipo doc. intestatario C/C', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">N° DOC. INTEST. C/C</span></div>${textHtml('cc_intestatario_doc_num', 'Numero doc. intestatario C/C', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">EMESSO DA</span></div>${textHtml('cc_intestatario_doc_emesso_da', 'Ente emissione doc. intestatario C/C', '', '')}</div>
        <div class="f"><div class="f-head"><span class="lbl">SCADENZA DOC.</span></div>${textHtml('cc_intestatario_doc_scadenza', 'Scadenza doc. intestatario C/C', '', '')}</div>
      </div>
    </div>
  </div>

  <div class="card">
    <div class="card-hdr"><span class="card-hdr-title">7. SEZIONE SPECIFICA CONDOMINI</span></div>
    <div class="card-body">
      <div class="row" style="grid-template-columns: 1.25fr 1.25fr 0.65fr;">
        <div class="f"><div class="f-head"><span class="lbl">GESTIONE CONDOMINIO</span></div><div class="chk-box compact">${chkHtml('condominio_con_amm', 'Con Amministratore', exclusiveJs(condGrp, 'condominio_con_amm'))}${chkHtml('condominio_senza_amm', 'Senza Amministratore', exclusiveJs(condGrp, 'condominio_senza_amm'))}</div></div>
        <div class="f"><div class="f-head"><span class="lbl">STUDIO / AMMINISTRATORE</span></div>${textHtml('studio_amm_nome', 'Studio amministrazione', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">N° UNITÀ IMM.</span></div>${textHtml('num_unita', 'Numero unità', '', 'num')}</div>
      </div>
      <div class="row" style="grid-template-columns: 0.9fr 1.4fr;">
        <div class="f"><div class="f-head"><span class="lbl">P.IVA / C.F. AMMINISTRATORE</span></div>${textHtml('studio_amm_piva', 'P.IVA/CF amministratore', 'alnum_upper', 'pivacf')}</div>
        <div class="f"><div class="f-head"><span class="lbl">PEC / EMAIL / TELEFONO STUDIO AMMINISTRAZIONE</span></div>${textHtml('studio_amm_contatti', 'Contatti studio', '', '')}</div>
      </div>
    </div>
  </div>

  <div class="card">
    <div class="card-hdr"><span class="card-hdr-title">8. INDIRIZZO DI FATTURAZIONE DIVERSO DA SEDE LEGALE</span>${chkHtml('fatturazione_diversa', 'Indirizzo fatturazione diverso')}</div>
    <div class="card-body">
      <div class="row" style="grid-template-columns: 1fr 16mm 25mm 46mm 13mm;">
        <div class="f"><div class="f-head"><span class="lbl">VIA / PIAZZA FATTURAZIONE</span></div>${textHtml('fatt_via', 'Via fatturazione', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">N° CIV.</span></div>${textHtml('fatt_civ', 'Civico fatturazione', '', '')}</div>
        <div class="f"><div class="f-head"><span class="lbl">CAP</span>${hintHtml('fatt_cap', true)}</div>${combHtml('fatt_cap', 5, 'CAP fatturazione', 'digits', 'fatt_comune', 'cap')}</div>
        <div class="f"><div class="f-head"><span class="lbl">COMUNE FATTURAZIONE</span></div>${textHtml('fatt_comune', 'Comune fatturazione', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">PROV.</span>${hintHtml('fatt_prov', true)}</div>${combHtml('fatt_prov', 2, 'Provincia fatturazione', 'alpha_upper', 'fascia_oraria_qc', 'prov')}</div>
      </div>
    </div>
  </div>

  <div class="card">
    <div class="card-hdr"><span class="card-hdr-title">9. QUALITY CALL, MODALITÀ CONTATTO, CONSENSI &amp; NOTE</span></div>
    <div class="card-body">
      <div class="row" style="grid-template-columns: 0.9fr 1.6fr;">
        <div class="f"><div class="f-head"><span class="lbl">FASCIA ORARIA PREFERITA QC</span></div>${textHtml('fascia_oraria_qc', 'Fascia oraria QC', '', '')}</div>
        <div class="f"><div class="f-head"><span class="lbl">MODALITÀ CONTATTO</span></div><div class="chk-box compact">${chkHtml('contatto_appuntamento', 'Appuntamento', exclusiveJs(contattoGrp, 'contatto_appuntamento'))}${chkHtml('contatto_porta', 'Porta a Porta', exclusiveJs(contattoGrp, 'contatto_porta'))}${chkHtml('contatto_cliente', 'Contatto Cliente', exclusiveJs(contattoGrp, 'contatto_cliente'))}</div></div>
      </div>
      <div class="row" style="grid-template-columns: 1fr;">
        <div class="f"><div class="f-head"><span class="lbl">CONSENSI PRIVACY &amp; DIRITTO DI RIPENSAMENTO</span></div><div class="chk-box compact">${chkHtml('consenso_privacy', 'Privacy Contrattuale (OBBLIGATORIO)')}${chkHtml('consenso_marketing', 'Marketing Fornitore')}${chkHtml('consenso_profilazione', 'Profilazione')}${chkHtml('consenso_terzi', 'Terzi')}${chkHtml('rinuncia_ripensamento', 'Richiesta di esecuzione anticipata')}</div></div>
      </div>
      <div class="row" style="grid-template-columns: 1fr;">
        <div class="f"><div class="f-head"><span class="lbl">NOTE / ANNOTAZIONI PRATICA</span></div><div class="box note" data-field="note" data-type="multiline" data-tu="Note"></div></div>
      </div>
    </div>
  </div>

  <div class="card">
    <div class="card-hdr"><span class="card-hdr-title">10. TIMBRO AZIENDALE E FIRMA LEGALE RAPPRESENTANTE / AMMINISTRATORE</span></div>
    <div class="card-body">
      <div class="row" style="grid-template-columns: 0.85fr 1.1fr 1.1fr;">
        <div class="f"><div class="f-head"><span class="lbl">LUOGO E DATA FIRMA</span></div>${textHtml('firma_luogo_data', 'Luogo e data firma', '', '')}</div>
        <div class="f"><div class="f-head"><span class="lbl">FIRMA LEGALE RAPPRESENTANTE</span></div><div class="box sig"></div></div>
        <div class="f"><div class="f-head"><span class="lbl">TIMBRO AZIENDA / FIRMA INTESTATARIO C/C</span></div><div class="box sig"></div></div>
      </div>
    </div>
  </div>
  <div class="footer-note"><span>${cfg.defaultFooterNote}</span><span>Pag. 2 di 2</span></div>
</div>
${measureScript()}
</body></html>`;
}

function buildCondominiHtml(cfg) {
  const opGrp = ['op_switch', 'op_voltura', 'op_subentro', 'op_prima_att'];
  const condGrp = ['condominio_con_amm', 'condominio_senza_amm'];
  const accGrp = ['accise_si', 'accise_no'];
  const ivaGrp = ['iva_ordinaria', 'iva_agevolata', 'iva_esente'];
  const rappSexGrp = ['rapp_sesso_m', 'rapp_sesso_f'];
  const rappDocGrp = ['rapp_doc_ci', 'rapp_doc_patente', 'rapp_doc_passaporto'];
  const titGrp = ['titolo_proprieta', 'titolo_locazione', 'titolo_comodato'];
  const lTenGrp = ['luce_bt_230', 'luce_bt_400', 'luce_mt'];
  const lFasGrp = ['luce_monofase', 'luce_trifase'];
  const lMerGrp = ['luce_mercato_libero', 'luce_mercato_stg'];
  const pagGrp = ['pag_sdd', 'pag_bollettino'];
  const ccTipoGrp = ['cc_azienda_societa', 'cc_diverso', 'cc_cointestato'];
  const contattoGrp = ['contatto_appuntamento', 'contatto_porta', 'contatto_cliente'];

  const copySedeJs = `if(event.target.value!=='Off'){['via','civ','cap','comune','prov'].forEach(function(k){var s=this.getField('sede_legale_'+k),d=this.getField('sede_forn_'+k);if(s&&d)d.value=s.value;},this);}`;

  return `<!DOCTYPE html><html lang="it"><head><meta charset="UTF-8"><title>Modulo Condomini Luce &amp; Gas (v${cfg.versionLabel})</title>
<style>${sharedCss('condomini')}</style></head><body>
<div class="page">
  <div class="hdr">
    <div class="hdr-left">
      <div class="hdr-ver-row"><span class="hdr-ver">${versionLine(cfg)}</span></div>
      <div class="hdr-badge"><span class="hdr-badge-title">MODULO CONDOMINI</span></div>
      <span class="hdr-sub">${cfg.subtitle} · PAG. 1/2</span>
    </div>
    <div class="hdr-right">
      <div class="hdr-top-row">
        <div class="f">
          <div class="f-head"><span class="lbl">MESE / ANNO</span>${hintHtml('mese_anno_mm', true)}</div>
          <div class="ma-row">${combHtml('mese_anno_mm', 2, 'Mese', 'digits', 'mese_anno_aaaa', 'mm')}<span class="slash">/</span>${combHtml('mese_anno_aaaa', 4, 'Anno', 'digits', 'data_gg', 'aaaa')}</div>
        </div>
        <div class="f">
          <div class="f-head"><span class="lbl">DATA COMPILAZIONE</span>${hintHtml('data_aaaa')}</div>
          ${dateCombHtml('data', 'Data', 'offerta_tariffa')}
        </div>
      </div>
      <div class="f"><div class="f-head"><span class="lbl">OFFERTA / TARIFFA / CTE</span></div>${textHtml('offerta_tariffa', 'Offerta / Tariffa', '', '')}</div>
    </div>
  </div>

  <div class="strip">
    <div class="strip-group"><span class="strip-lbl">FORNITURA:</span>${chkHtml('fornitura_luce', 'Luce')}${chkHtml('fornitura_gas', 'Gas')}</div>
    <div class="strip-sep"></div>
    <div class="strip-group"><span class="strip-lbl">OPERAZIONE:</span>${chkHtml('op_switch', 'Switch', exclusiveJs(opGrp, 'op_switch'))}${chkHtml('op_voltura', 'Voltura', exclusiveJs(opGrp, 'op_voltura'))}${chkHtml('op_subentro', 'Subentro', exclusiveJs(opGrp, 'op_subentro'))}${chkHtml('op_prima_att', 'Prima Attiv.', exclusiveJs(opGrp, 'op_prima_att'))}</div>
  </div>

  <div class="card">
    <div class="card-hdr"><span class="card-hdr-title">1. DATI DEL CONDOMINIO</span></div>
    <div class="card-body">
      <div class="row" style="grid-template-columns: 1.4fr 1.0fr 0.45fr;">
        <div class="f"><div class="f-head"><span class="lbl">DENOMINAZIONE CONDOMINIO</span></div>${textHtml('ragione_sociale', 'Denominazione condominio', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">CODICE FISCALE CONDOMINIO</span>${hintHtml('cf_azienda')}</div>${textHtml('cf_azienda', 'CF condominio', 'alnum_upper', 'pivacf')}</div>
        <div class="f"><div class="f-head"><span class="lbl">N° UNITÀ</span></div>${textHtml('num_unita', 'Numero unità immobiliari', '', 'num')}</div>
      </div>
      <div class="row" style="grid-template-columns: 1.2fr 0.65fr 1fr;">
        <div class="f"><div class="f-head"><span class="lbl">GESTIONE CONDOMINIO</span></div><div class="chk-box compact">${chkHtml('condominio_con_amm', 'Con Amministratore', exclusiveJs(condGrp, 'condominio_con_amm'))}${chkHtml('condominio_senza_amm', 'Senza Amministratore', exclusiveJs(condGrp, 'condominio_senza_amm'))}</div></div>
        <div class="f"><div class="f-head"><span class="lbl">CODICE SDI</span>${hintHtml('codice_sdi', true)}</div>${combHtml('codice_sdi', 7, 'Codice SDI', 'alnum_upper', 'sede_legale_via', 'sdi', [3])}</div>
        <div class="f"><div class="f-head"><span class="lbl">PEC CONDOMINIO / STUDIO</span>${hintHtml('pec_aziendale')}</div>${textHtml('pec_aziendale', 'PEC condominio', '', 'email')}</div>
      </div>
      <div class="row" style="grid-template-columns: 1fr 16mm 25mm 46mm 13mm;">
        <div class="f"><div class="f-head"><span class="lbl">INDIRIZZO CONDOMINIO (VIA / PIAZZA)</span></div>${textHtml('sede_legale_via', 'Via condominio', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">N° CIV.</span></div>${textHtml('sede_legale_civ', 'Civico condominio', '', 'sync')}</div>
        <div class="f"><div class="f-head"><span class="lbl">CAP</span>${hintHtml('sede_legale_cap', true)}</div>${combHtml('sede_legale_cap', 5, 'CAP condominio', 'digits', 'sede_legale_comune', 'cap')}</div>
        <div class="f"><div class="f-head"><span class="lbl">COMUNE</span></div>${textHtml('sede_legale_comune', 'Comune condominio', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">PROV.</span>${hintHtml('sede_legale_prov', true)}</div>${combHtml('sede_legale_prov', 2, 'Provincia condominio', 'alpha_upper', 'studio_amm_nome', 'prov')}</div>
      </div>
    </div>
  </div>

  <div class="card">
    <div class="card-hdr"><span class="card-hdr-title">2. AMMINISTRATORE / STUDIO DI AMMINISTRAZIONE E DOCUMENTO</span></div>
    <div class="card-body">
      <div class="row" style="grid-template-columns: 1.15fr 0.85fr 1.15fr;">
        <div class="f"><div class="f-head"><span class="lbl">STUDIO DI AMMINISTRAZIONE</span></div>${textHtml('studio_amm_nome', 'Studio amministrazione', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">P.IVA / C.F. STUDIO</span>${hintHtml('studio_amm_piva')}</div>${textHtml('studio_amm_piva', 'P.IVA/CF studio', 'alnum_upper', 'pivacf')}</div>
        <div class="f"><div class="f-head"><span class="lbl">CONTATTI STUDIO (EMAIL / TEL / PEC)</span></div>${textHtml('studio_amm_contatti', 'Contatti studio', '', '')}</div>
      </div>
      <div class="row" style="grid-template-columns: 1fr 1fr 24mm 60mm;">
        <div class="f"><div class="f-head"><span class="lbl">COGNOME AMMINISTRATORE / REF.</span></div>${textHtml('rapp_cognome', 'Cognome amministratore', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">NOME</span></div>${textHtml('rapp_nome', 'Nome amministratore', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">SESSO</span></div><div class="chk-box">${chkHtml('rapp_sesso_m', 'M', exclusiveJs(rappSexGrp, 'rapp_sesso_m'))}${chkHtml('rapp_sesso_f', 'F', exclusiveJs(rappSexGrp, 'rapp_sesso_f'))}</div></div>
        <div class="f"><div class="f-head"><span class="lbl">TEL. FISSO STUDIO</span>${hintHtml('tel_aziendale')}</div>${textHtml('tel_aziendale', 'Telefono studio', '', 'phone')}</div>
      </div>
      <div class="row" style="grid-template-columns: 1fr 13mm 47mm 85mm;">
        <div class="f"><div class="f-head"><span class="lbl">NATO/A A</span></div>${textHtml('rapp_luogo_nascita', 'Comune nascita', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">PROV.</span>${hintHtml('rapp_prov_nascita', true)}</div>${combHtml('rapp_prov_nascita', 2, 'Provincia nascita', 'alpha_upper', 'rapp_nascita_gg', 'prov')}</div>
        <div class="f"><div class="f-head"><span class="lbl">DATA NASCITA</span>${hintHtml('rapp_nascita_aaaa', true)}</div>${dateCombHtml('rapp_nascita', 'Data nascita', 'rapp_cf')}</div>
        <div class="f"><div class="f-head"><span class="lbl">CODICE FISCALE AMMINISTRATORE</span>${hintHtml('rapp_cf')}</div>${combHtml('rapp_cf', 16, 'CF amministratore', 'alnum_upper', 'rapp_cellulare', 'cf_rapp', [3, 6, 11, 15])}</div>
      </div>
      <div class="row" style="grid-template-columns: 0.9fr 1.1fr 1.2fr 1.0fr;">
        <div class="f"><div class="f-head"><span class="lbl">CELLULARE (QC / OTP)</span>${hintHtml('rapp_cellulare')}</div>${textHtml('rapp_cellulare', 'Cellulare amministratore', '', 'phone')}</div>
        <div class="f"><div class="f-head"><span class="lbl">E-MAIL AMMINISTRAZIONE</span>${hintHtml('email_amm')}</div>${textHtml('email_amm', 'E-mail amministrazione', '', 'email')}</div>
        <div class="f"><div class="f-head"><span class="lbl">DOCUMENTO</span></div><div class="chk-box">${chkHtml('rapp_doc_ci', 'C.I./CIE', exclusiveJs(rappDocGrp, 'rapp_doc_ci'))}${chkHtml('rapp_doc_patente', 'Patente', exclusiveJs(rappDocGrp, 'rapp_doc_patente'))}${chkHtml('rapp_doc_passaporto', 'Passap.', exclusiveJs(rappDocGrp, 'rapp_doc_passaporto'))}</div></div>
        <div class="f"><div class="f-head"><span class="lbl">N° DOCUMENTO</span></div>${textHtml('rapp_num_doc', 'Numero documento', 'upper', 'upper')}</div>
      </div>
      <div class="row" style="grid-template-columns: 1fr 47mm 47mm;">
        <div class="f"><div class="f-head"><span class="lbl">EMESSO DA</span></div>${textHtml('rapp_emesso_da', 'Emesso da', '', '')}</div>
        <div class="f"><div class="f-head"><span class="lbl">DATA RILASCIO</span>${hintHtml('rapp_rilascio_aaaa', true)}</div>${dateCombHtml('rapp_rilascio', 'Data rilascio', 'rapp_scadenza_gg')}</div>
        <div class="f"><div class="f-head"><span class="lbl">DATA SCADENZA</span>${hintHtml('rapp_scadenza_aaaa', true)}</div>${dateCombHtml('rapp_scadenza', 'Data scadenza', 'sede_forn_via')}</div>
      </div>
      <div class="row" style="grid-template-columns: 1fr 16mm 25mm 46mm 13mm;">
        <div class="f"><div class="f-head"><span class="lbl">RESIDENZA AMMINISTRATORE (VIA / PIAZZA)</span></div>${textHtml('rapp_res_via', 'Residenza amministratore via', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">N° CIV.</span></div>${textHtml('rapp_res_civ', 'Civico residenza amministratore', '', '')}</div>
        <div class="f"><div class="f-head"><span class="lbl">CAP</span>${hintHtml('rapp_res_cap', true)}</div>${combHtml('rapp_res_cap', 5, 'CAP residenza amministratore', 'digits', 'rapp_res_comune', 'cap')}</div>
        <div class="f"><div class="f-head"><span class="lbl">COMUNE</span></div>${textHtml('rapp_res_comune', 'Comune residenza amministratore', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">PROV.</span>${hintHtml('rapp_res_prov', true)}</div>${combHtml('rapp_res_prov', 2, 'Provincia residenza amministratore', 'alpha_upper', 'sede_forn_via', 'prov')}</div>
      </div>
    </div>
  </div>

  <div class="card">
    <div class="card-hdr"><span class="card-hdr-title">3. FORNITURA LUCE &amp; GAS CONDOMINIO</span>${chkHtml('sede_forn_uguale', 'Fornitura come indirizzo condominio', copySedeJs)}</div>
    <div class="card-body">
      <div class="row" style="grid-template-columns: 1fr 16mm 25mm 46mm 13mm;">
        <div class="f"><div class="f-head"><span class="lbl">INDIRIZZO FORNITURA (SE DIVERSO)</span></div>${textHtml('sede_forn_via', 'Indirizzo fornitura', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">N° CIV.</span></div>${textHtml('sede_forn_civ', 'Civico fornitura', '', '')}</div>
        <div class="f"><div class="f-head"><span class="lbl">CAP</span>${hintHtml('sede_forn_cap', true)}</div>${combHtml('sede_forn_cap', 5, 'CAP fornitura', 'digits', 'sede_forn_comune', 'cap')}</div>
        <div class="f"><div class="f-head"><span class="lbl">COMUNE</span></div>${textHtml('sede_forn_comune', 'Comune fornitura', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">PROV.</span>${hintHtml('sede_forn_prov', true)}</div>${combHtml('sede_forn_prov', 2, 'Provincia fornitura', 'alpha_upper', 'luce_pod', 'prov')}</div>
      </div>
      <div class="row" style="grid-template-columns: 72mm 1fr;">
        <div class="f"><div class="f-head"><span class="lbl">CODICE POD (LUCE)</span>${hintHtml('luce_pod')}</div>${combHtml('luce_pod', 15, 'Codice POD', 'alnum_upper', 'luce_fornitore_uscente', 'pod', [2, 5, 6, 14])}</div>
        <div class="f"><div class="f-head"><span class="lbl">FORNITORE USCENTE LUCE</span></div>${textHtml('luce_fornitore_uscente', 'Fornitore uscente luce', '', '')}</div>
      </div>
      <div class="row" style="grid-template-columns: 0.72fr 0.72fr 0.96fr 0.84fr 1.48fr;">
        <div class="f"><div class="f-head"><span class="lbl">POT. IMP. (KW)</span>${hintHtml('luce_pot_imp', true)}</div>${textHtml('luce_pot_imp', 'Pot. impegnata', '', 'num')}</div>
        <div class="f"><div class="f-head"><span class="lbl">POT. DISP. (KW)</span>${hintHtml('luce_pot_disp', true)}</div>${textHtml('luce_pot_disp', 'Pot. disponibile', '', 'num')}</div>
        <div class="f"><div class="f-head"><span class="lbl">CONSUMO (KWH/A)</span>${hintHtml('luce_consumo_annuo', true)}</div>${textHtml('luce_consumo_annuo', 'Consumo kWh', '', 'num')}</div>
        <div class="f"><div class="f-head"><span class="lbl">SPESA (€)</span>${hintHtml('luce_spesa_annua', true)}</div>${textHtml('luce_spesa_annua', 'Spesa luce', '', 'num')}</div>
        <div class="f"><div class="f-head"><span class="lbl">DISTRIBUTORE LOCALE LUCE</span></div>${textHtml('luce_distributore', 'Distributore luce', '', '')}</div>
      </div>
      <div class="row" style="grid-template-columns: 1.25fr 0.9fr 1.0fr;">
        <div class="f"><div class="f-head"><span class="lbl">TENSIONE</span></div><div class="chk-box compact">${chkHtml('luce_bt_230', 'BT 230V', exclusiveJs(lTenGrp, 'luce_bt_230'))}${chkHtml('luce_bt_400', 'BT 400V', exclusiveJs(lTenGrp, 'luce_bt_400'))}${chkHtml('luce_mt', 'MT', exclusiveJs(lTenGrp, 'luce_mt'))}</div></div>
        <div class="f"><div class="f-head"><span class="lbl">FASI</span></div><div class="chk-box compact">${chkHtml('luce_monofase', 'Monof.', exclusiveJs(lFasGrp, 'luce_monofase'))}${chkHtml('luce_trifase', 'Trif.', exclusiveJs(lFasGrp, 'luce_trifase'))}</div></div>
        <div class="f"><div class="f-head"><span class="lbl">MERCATO</span></div><div class="chk-box compact">${chkHtml('luce_mercato_libero', 'Libero', exclusiveJs(lMerGrp, 'luce_mercato_libero'))}${chkHtml('luce_mercato_stg', 'STG/Tutela', exclusiveJs(lMerGrp, 'luce_mercato_stg'))}</div></div>
      </div>
      <div class="row" style="grid-template-columns: 68mm 1fr;">
        <div class="f"><div class="f-head"><span class="lbl">CODICE PDR (GAS)</span>${hintHtml('gas_pdr')}</div>${combHtml('gas_pdr', 14, 'Codice PDR', 'digits', 'gas_fornitore_uscente', 'pdr', [4, 8, 12])}</div>
        <div class="f"><div class="f-head"><span class="lbl">FORNITORE USCENTE GAS</span></div>${textHtml('gas_fornitore_uscente', 'Fornitore uscente gas', '', '')}</div>
      </div>
      <div class="row" style="grid-template-columns: 2.35fr 0.78fr 0.72fr;">
        <div class="f"><div class="f-head"><span class="lbl">DESTINAZIONE D'USO GAS</span></div><div class="chk-box">${chkHtml('gas_uso_risc', 'Riscaldamento')}${chkHtml('gas_uso_cottura', 'Cottura')}${chkHtml('gas_uso_acqua', 'Acqua Calda')}${chkHtml('gas_uso_proc', 'Altro')}</div></div>
        <div class="f"><div class="f-head"><span class="lbl">CONSUMO (SMC)</span>${hintHtml('gas_consumo_annuo', true)}</div>${textHtml('gas_consumo_annuo', 'Consumo Smc', '', 'num')}</div>
        <div class="f"><div class="f-head"><span class="lbl">SPESA (€)</span>${hintHtml('gas_spesa_annua', true)}</div>${textHtml('gas_spesa_annua', 'Spesa gas', '', 'num')}</div>
      </div>
      <div class="row" style="grid-template-columns: 1.05fr 0.72fr 1.45fr 0.76fr;">
        <div class="f"><div class="f-head"><span class="lbl">MATRICOLA GAS</span></div>${textHtml('gas_matricola', 'Matricola', '', '')}</div>
        <div class="f"><div class="f-head"><span class="lbl">CLASSE/CALIBRO</span></div>${textHtml('gas_classe_calibro', 'Classe/Calibro', '', '')}</div>
        <div class="f"><div class="f-head"><span class="lbl">DISTRIBUTORE / CODICE REMI</span></div>${textHtml('gas_distributore_remi', 'Distributore/REMI', '', '')}</div>
        <div class="f"><div class="f-head"><span class="lbl">LETTURA (MC)</span>${hintHtml('gas_lettura', true)}</div>${textHtml('gas_lettura', 'Lettura', '', 'num')}</div>
      </div>
    </div>
  </div>
  <div class="footer-note"><span>${cfg.defaultFooterNote}</span><span>Pag. 1 di 2</span></div>
</div>

<!-- PAGINA 2 CONDOMINI: CATASTO, PAGAMENTO, FATTURAZIONE, CONSENSI & FIRME -->
<div class="page">
  <div class="hdr">
    <div class="hdr-left">
      <div class="hdr-ver-row"><span class="hdr-ver">${versionLine(cfg)}</span></div>
      <div class="hdr-badge"><span class="hdr-badge-title long">MODULO CONDOMINI — ALLEGATO</span></div>
      <span class="hdr-sub">CATASTO, PAGAMENTO, FATTURAZIONE &amp; FIRME · PAG. 2/2</span>
    </div>
    <div class="hdr-right">
      <div class="row" style="grid-template-columns: 1fr 1fr;">
        <div class="f"><div class="f-head"><span class="lbl">FORNITORE DESTINAZIONE</span></div>${textHtml('fornitore_destinazione', 'Fornitore destinazione', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">CANALE / CODICE AGENTE</span></div>${textHtml('codice_agente', 'Codice Agente / Canale', 'upper', 'upper')}</div>
      </div>
      <div class="f"><div class="f-head"><span class="lbl">PROFILO PRELIEVO GAS 4 CARATTERI (ES. C3E1)</span></div>${textHtml('gas_profilo_prelievo', 'Profilo prelievo Gas', 'alnum_upper', 'alnum_upper')}</div>
    </div>
  </div>

  <div class="card">
    <div class="card-hdr"><span class="card-hdr-title">4. CATASTO, TITOLO IMMOBILE, REGIME IVA &amp; ACCISE</span></div>
    <div class="card-body">
      <div class="row" style="grid-template-columns: 1.4fr 1fr 1.1fr;">
        <div class="f"><div class="f-head"><span class="lbl">TITOLO IMMOBILE</span></div><div class="chk-box">${chkHtml('titolo_proprieta', 'Proprietà', exclusiveJs(titGrp, 'titolo_proprieta'))}${chkHtml('titolo_locazione', 'Locazione', exclusiveJs(titGrp, 'titolo_locazione'))}${chkHtml('titolo_comodato', 'Comodato', exclusiveJs(titGrp, 'titolo_comodato'))}</div></div>
        <div class="f"><div class="f-head"><span class="lbl">CATASTO (FG / PART / SUB)</span></div><div class="catasto-row">${textHtml('catasto_fg', 'Foglio', '', '')}<span class="slash">/</span>${textHtml('catasto_part', 'Particella', '', '')}<span class="slash">/</span>${textHtml('catasto_sub', 'Subalterno', '', '')}</div></div>
        <div class="f"><div class="f-head"><span class="lbl">ACCISE AGEVOLATE</span></div><div class="chk-box">${chkHtml('accise_si', 'Sì', exclusiveJs(accGrp, 'accise_si'))}${chkHtml('accise_no', 'No', exclusiveJs(accGrp, 'accise_no'))}</div></div>
      </div>
      <div class="row" style="grid-template-columns: 1fr;">
        <div class="f"><div class="f-head"><span class="lbl">REGIME IVA CONDOMINIO</span></div><div class="chk-box compact">${chkHtml('iva_ordinaria', 'Ordinaria 22%', exclusiveJs(ivaGrp, 'iva_ordinaria'))}${chkHtml('iva_agevolata', 'Agevolata 10% (Solo usi domestici / parti comuni)', exclusiveJs(ivaGrp, 'iva_agevolata'))}${chkHtml('iva_esente', 'Esente', exclusiveJs(ivaGrp, 'iva_esente'))}</div></div>
      </div>
    </div>
  </div>

  <div class="card">
    <div class="card-hdr"><span class="card-hdr-title">5. PAGAMENTO SDD / IBAN CONDOMINIO &amp; INTESTAZIONE C/C</span></div>
    <div class="card-body">
      <div class="row" style="grid-template-columns: 1.2fr 1fr;">
        <div class="f"><div class="f-head"><span class="lbl">MODALITÀ DI PAGAMENTO</span></div><div class="chk-box compact">${chkHtml('pag_sdd', 'Addebito SDD', exclusiveJs(pagGrp, 'pag_sdd'))}${chkHtml('pag_bollettino', 'Bollettino', exclusiveJs(pagGrp, 'pag_bollettino'))}</div></div>
        <div class="f"><div class="f-head"><span class="lbl">INVIO BOLLETTA</span></div><div class="chk-box compact">${chkHtml('bolletta_web', 'Digitale Email')}${chkHtml('bolletta_cartacea', 'Cartacea')}${chkHtml('bolletta_solo_sdi', 'Solo SDI')}</div></div>
      </div>
      <div class="row" style="grid-template-columns: 1fr;">
        <div class="f"><div class="f-head"><span class="lbl">CODICE IBAN CONDOMINIO</span>${hintHtml('iban_aziendale')}</div>${combHtml('iban_aziendale', 27, 'Codice IBAN condominio', 'alnum_upper', 'cc_intestatario_nome', 'iban', [4, 8, 12, 16, 20, 24])}</div>
      </div>
      <div class="row" style="grid-template-columns: 1fr;">
        <div class="f"><div class="f-head"><span class="lbl">INTESTAZIONE C/C</span></div><div class="chk-box compact">${chkHtml('cc_azienda_societa', 'Stesso Condominio', exclusiveJs(ccTipoGrp, 'cc_azienda_societa'))}${chkHtml('cc_diverso', 'Intestatario Diverso', exclusiveJs(ccTipoGrp, 'cc_diverso'))}${chkHtml('cc_cointestato', 'Cointestato', exclusiveJs(ccTipoGrp, 'cc_cointestato'))}</div></div>
      </div>
      <div class="row" style="grid-template-columns: 1fr 85mm;">
        <div class="f"><div class="f-head"><span class="lbl">INTESTATARIO C/C DIVERSO / 1° INTESTATARIO</span></div>${textHtml('cc_intestatario_nome', 'Intestatario C/C diverso', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">C.F. / P.IVA INTESTATARIO C/C</span>${hintHtml('cc_intestatario_cf')}</div>${textHtml('cc_intestatario_cf', 'CF/P.IVA intestatario C/C', 'alnum_upper', 'pivacf')}</div>
      </div>
      <div class="row" style="grid-template-columns: 0.9fr 1.1fr 0.45fr 0.55fr 0.9fr 0.4fr;">
        <div class="f"><div class="f-head"><span class="lbl">RELAZIONE / QUALIFICA</span></div>${textHtml('cc_intestatario_relazione', 'Relazione intestatario C/C', '', '')}</div>
        <div class="f"><div class="f-head"><span class="lbl">VIA INTESTATARIO C/C</span></div>${textHtml('cc_intestatario_via', 'Via intestatario C/C', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">CIV.</span></div>${textHtml('cc_intestatario_civ', 'Civico intestatario C/C', '', '')}</div>
        <div class="f"><div class="f-head"><span class="lbl">CAP</span></div>${textHtml('cc_intestatario_cap', 'CAP intestatario C/C', 'digits', 'cap')}</div>
        <div class="f"><div class="f-head"><span class="lbl">COMUNE</span></div>${textHtml('cc_intestatario_comune', 'Comune intestatario C/C', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">PROV.</span></div>${textHtml('cc_intestatario_prov', 'Prov. intestatario C/C', 'upper', 'prov')}</div>
      </div>
      <div class="row" style="grid-template-columns: 1fr 85mm;">
        <div class="f"><div class="f-head"><span class="lbl">2° INTESTATARIO (SE COINTESTATO)</span></div>${textHtml('cc_secondo_nome', 'Secondo intestatario', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">C.F. 2° INTESTATARIO</span>${hintHtml('cc_secondo_cf')}</div>${textHtml('cc_secondo_cf', 'CF secondo intestatario', 'alnum_upper', 'cf_rapp')}</div>
      </div>
    </div>
  </div>

  <div class="card">
    <div class="card-hdr"><span class="card-hdr-title">6. INDIRIZZO DI FATTURAZIONE DIVERSO</span>${chkHtml('fatturazione_diversa', 'Indirizzo fatturazione diverso')}</div>
    <div class="card-body">
      <div class="row" style="grid-template-columns: 1fr 16mm 25mm 46mm 13mm;">
        <div class="f"><div class="f-head"><span class="lbl">VIA / PIAZZA FATTURAZIONE</span></div>${textHtml('fatt_via', 'Via fatturazione', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">N° CIV.</span></div>${textHtml('fatt_civ', 'Civico fatturazione', '', '')}</div>
        <div class="f"><div class="f-head"><span class="lbl">CAP</span>${hintHtml('fatt_cap', true)}</div>${combHtml('fatt_cap', 5, 'CAP fatturazione', 'digits', 'fatt_comune', 'cap')}</div>
        <div class="f"><div class="f-head"><span class="lbl">COMUNE FATTURAZIONE</span></div>${textHtml('fatt_comune', 'Comune fatturazione', 'upper', 'upper')}</div>
        <div class="f"><div class="f-head"><span class="lbl">PROV.</span>${hintHtml('fatt_prov', true)}</div>${combHtml('fatt_prov', 2, 'Provincia fatturazione', 'alpha_upper', 'fascia_oraria_qc', 'prov')}</div>
      </div>
    </div>
  </div>

  <div class="card">
    <div class="card-hdr"><span class="card-hdr-title">7. QUALITY CALL, MODALITÀ CONTATTO, CONSENSI &amp; NOTE</span></div>
    <div class="card-body">
      <div class="row" style="grid-template-columns: 0.9fr 1.6fr;">
        <div class="f"><div class="f-head"><span class="lbl">FASCIA ORARIA PREFERITA QC</span></div>${textHtml('fascia_oraria_qc', 'Fascia oraria QC', '', '')}</div>
        <div class="f"><div class="f-head"><span class="lbl">MODALITÀ CONTATTO</span></div><div class="chk-box compact">${chkHtml('contatto_appuntamento', 'Appuntamento', exclusiveJs(contattoGrp, 'contatto_appuntamento'))}${chkHtml('contatto_porta', 'Porta a Porta', exclusiveJs(contattoGrp, 'contatto_porta'))}${chkHtml('contatto_cliente', 'Contatto Cliente', exclusiveJs(contattoGrp, 'contatto_cliente'))}</div></div>
      </div>
      <div class="row" style="grid-template-columns: 1fr;">
        <div class="f"><div class="f-head"><span class="lbl">CONSENSI PRIVACY &amp; DIRITTO DI RIPENSAMENTO</span></div><div class="chk-box compact">${chkHtml('consenso_privacy', 'Privacy Contrattuale (OBBLIGATORIO)')}${chkHtml('consenso_marketing', 'Marketing Fornitore')}${chkHtml('consenso_profilazione', 'Profilazione')}${chkHtml('consenso_terzi', 'Terzi')}${chkHtml('rinuncia_ripensamento', 'Richiesta di esecuzione anticipata')}</div></div>
      </div>
      <div class="row" style="grid-template-columns: 1fr;">
        <div class="f"><div class="f-head"><span class="lbl">NOTE / ANNOTAZIONI PRATICA</span></div><div class="box note" data-field="note" data-type="multiline" data-tu="Note"></div></div>
      </div>
    </div>
  </div>

  <div class="card">
    <div class="card-hdr"><span class="card-hdr-title">8. SOTTOSCRIZIONE E FIRMA AMMINISTRATORE / REFERENTE</span></div>
    <div class="card-body">
      <div class="row" style="grid-template-columns: 0.85fr 1.1fr 1.1fr;">
        <div class="f"><div class="f-head"><span class="lbl">LUOGO E DATA FIRMA</span></div>${textHtml('firma_luogo_data', 'Luogo e data firma', '', '')}</div>
        <div class="f"><div class="f-head"><span class="lbl">FIRMA AMMINISTRATORE / REFERENTE</span></div><div class="box sig"></div></div>
        <div class="f"><div class="f-head"><span class="lbl">TIMBRO STUDIO / FIRMA INTESTATARIO C/C</span></div><div class="box sig"></div></div>
      </div>
    </div>
  </div>
  <div class="footer-note"><span>${cfg.defaultFooterNote}</span><span>Pag. 2 di 2</span></div>
</div>
${measureScript()}
</body></html>`;
}

function pdfEscape(str) {
  return String(str).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function injectAcroForm(pdfBuf, measureData, jsCode, mark = '') {
  const raw = pdfBuf.toString('latin1');
  const sxIdx = raw.lastIndexOf('startxref');
  const sxMatch = raw.substring(sxIdx).match(/startxref\s+(\d+)/);
  const xrefOffset = parseInt(sxMatch[1], 10);
  const trailerIdx = raw.indexOf('trailer', xrefOffset);
  const trailerSec = raw.substring(trailerIdx);
  const rootId = parseInt(trailerSec.match(/\/Root\s+(\d+)\s+0\s+R/)[1], 10);
  const infoM = trailerSec.match(/\/Info\s+(\d+)\s+0\s+R/);
  const infoId = infoM ? parseInt(infoM[1], 10) : -1;

  const xrefText = raw.substring(xrefOffset, trailerIdx);
  const entries = [];
  let curId = 0, inSub = false;
  for (const line of xrefText.split(/\r?\n/)) {
    const t = line.trim(); if (!t || t === 'xref') continue;
    const hdr = t.match(/^(\d+)\s+(\d+)$/);
    if (hdr) { curId = parseInt(hdr[1], 10); inSub = true; continue; }
    if (inSub) {
      const ent = t.match(/^(\d{10})\s+\d{5}\s+([fn])$/);
      if (ent) { if (ent[2] === 'n') entries.push([curId, parseInt(ent[1], 10)]); curId++; }
    }
  }
  entries.sort((a, b) => a[1] - b[1]);

  const objects = {};
  let maxId = 0;
  const pageIds = [];
  const pageDims = [];
  let pagesKidsOrder = [];

  for (let i = 0; i < entries.length; i++) {
    const id = entries[i][0];
    if (id > maxId) maxId = id;
    const start = entries[i][1];
    let end = (i + 1 < entries.length) ? entries[i + 1][1] : xrefOffset;
    while (end > start && (pdfBuf[end - 1] === 10 || pdfBuf[end - 1] === 13 || pdfBuf[end - 1] === 32)) end--;
    const objBytes = pdfBuf.subarray(start, end);
    const objStr = objBytes.toString('latin1');
    if (objStr.includes('/Type /Pages')) {
      const kidsM = objStr.match(/\/Kids\s*\[([^\]]+)\]/);
      if (kidsM) {
        pagesKidsOrder = [...kidsM[1].matchAll(/(\d+)\s+0\s+R/g)].map(m => parseInt(m[1], 10));
      }
    }
    objects[id] = objBytes;
  }

  // Fallback page discovery if needed
  const orderedIds = pagesKidsOrder.length ? pagesKidsOrder : entries.map(e => e[0]).filter(id => {
    const s = objects[id].toString('latin1');
    return s.includes('/Type /Page') && !s.includes('/Type /Pages');
  });

  for (const pid of orderedIds) {
    const objStr = objects[pid].toString('latin1');
    let pageW = 595.28, pageH = 841.89;
    const mb = objStr.match(/\/MediaBox\s*\[\s*([\d.\s]+)\]/);
    if (mb) {
      const nums = mb[1].trim().split(/\s+/).map(Number);
      pageW = nums[2] - nums[0]; pageH = nums[3] - nums[1];
    }
    pageIds.push(pid);
    pageDims.push({ pageW, pageH });
  }

  if (pageIds.length === 0) throw new Error('Nessuna pagina PDF trovata.');

  let nextId = maxId + 1;
  const allocId = () => nextId++;
  const addObj = (id, str) => { objects[id] = Buffer.from(`${id} 0 obj\n${str}\nendobj`, 'latin1'); };

  const helvId = allocId(); addObj(helvId, '<</Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding>>');
  const helvBId = allocId(); addObj(helvBId, '<</Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding>>');
  const zadbId = allocId(); addObj(zadbId, '<</Type /Font /Subtype /Type1 /BaseFont /ZapfDingbats>>');

  const jsStreamId = allocId();
  const jsBytes = zlib.deflateSync(Buffer.from(jsCode, 'latin1'));
  objects[jsStreamId] = Buffer.concat([
    Buffer.from(`${jsStreamId} 0 obj\n<</Filter /FlateDecode /Length ${jsBytes.length}>>\nstream\n`, 'latin1'),
    jsBytes,
    Buffer.from('\nendstream\nendobj', 'latin1')
  ]);
  const jsActionId = allocId(); addObj(jsActionId, `<</Type /Action /S /JavaScript /JS ${jsStreamId} 0 R>>`);
  const namesId = allocId(); addObj(namesId, `<</JavaScript <</Names [(FormValidation) ${jsActionId} 0 R]>>>>`);

  const apOffId = allocId();
  addObj(apOffId, `<</Type /XObject /Subtype /Form /BBox [0 0 10 10] /Length 3>>\nstream\nq Q\nendstream`);
  const apYesId = allocId();
  const apYesStream = 'q 0.059 0.153 0.267 RG 1.6 w 1 J 1 j 1.8 5.1 m 4.2 2.4 l 8.4 7.8 l S Q';
  addObj(apYesId, `<</Type /XObject /Subtype /Form /BBox [0 0 10 10] /Length ${apYesStream.length}>>\nstream\n${apYesStream}\nendstream`);

  const allWidgetIds = [];
  const pageWidgetIds = pageIds.map(() => []);

  for (const item of measureData.items) {
    const pIdx = Math.min(item.pageIndex || 0, pageIds.length - 1);
    const pageId = pageIds[pIdx];
    const { pageW, pageH } = pageDims[pIdx];

    const id = allocId();
    const rawX1 = item.x1 * pageW, rawX2 = item.x2 * pageW;
    const rawY2 = pageH - item.y1 * pageH, rawY1 = pageH - item.y2 * pageH;

    let padX = 1.15, padY = 1.05;
    if (item.type === 'checkbox') { padX = 0.85; padY = 0.85; }
    else if (item.type === 'comb') { padX = 0.72; padY = 1.0; }
    else if (item.type === 'hint') { padX = 0.2; padY = 0.35; }

    const x1 = +(rawX1 + padX).toFixed(2), x2 = +(rawX2 - padX).toFixed(2);
    const y1 = +(rawY1 + padY).toFixed(2), y2 = +(rawY2 - padY).toFixed(2);
    const rect = `[${x1} ${y1} ${x2} ${y2}]`;

    let dict = '';
    if (item.type === 'checkbox') {
      const aaStr = (item.aa && item.aa.u) ? `\n/AA <</U <</Type /Action /S /JavaScript /JS (${pdfEscape(item.aa.u)})>>>>` : '';
      dict = `<</Type /Annot\n/Subtype /Widget\n/FT /Btn\n/Ff 0\n/T (${pdfEscape(item.name)})\n/TU (${pdfEscape(item.tu)})\n/Rect ${rect}\n/F 4\n/BS <</W 0 /S /S>>\n/MK <</CA (4)>>\n/V /Off\n/AS /Off\n/AP <</N <</Yes ${apYesId} 0 R /Off ${apOffId} 0 R>>>>\n/P ${pageId} 0 R${aaStr}>>`;
    } else if (item.type === 'hint') {
      dict = `<</Type /Annot\n/Subtype /Widget\n/FT /Tx\n/Ff 1\n/Q 2\n/T (${pdfEscape(item.name)})\n/Rect ${rect}\n/F 4\n/BS <</W 0 /S /S>>\n/DA (/HelvB 5.6 Tf 0.725 0.11 0.11 rg)\n/V ()\n/DV ()\n/P ${pageId} 0 R>>`;
    } else {
      const isComb = item.type === 'comb';
      const isMulti = item.type === 'multiline';
      const ff = isComb ? 16777216 : (isMulti ? 4096 : 0);
      const maxLenStr = (isComb && item.maxlen) ? `\n/MaxLen ${item.maxlen}` : '';
      let fontSize = '8.2';
      if (isComb && item.maxlen > 0) {
        const cellW = (x2 - x1) / item.maxlen;
        fontSize = String(Math.min(8.2, Math.max(6.2, +(cellW * 0.68).toFixed(1))));
      }
      const aaParts = [];
      if (item.aa && (item.aa.k || item.aa.next)) {
        aaParts.push(`/K <</Type /Action /S /JavaScript /JS (_filterKey\\('${item.aa.k || ''}', '${item.aa.next || ''}', ${item.maxlen || 0}\\);)>>`);
      }
      if (item.aa && item.aa.v) {
        aaParts.push(`/V <</Type /Action /S /JavaScript /JS (_validateField.call\\(this, '${item.aa.v}'\\);)>>`);
      }
      const aaStr = aaParts.length ? `\n/AA <<${aaParts.join(' ')}>>` : '';
      dict = `<</Type /Annot\n/Subtype /Widget\n/FT /Tx\n/Ff ${ff}${maxLenStr}\n/T (${pdfEscape(item.name)})\n/TU (${pdfEscape(item.tu)})\n/Rect ${rect}\n/F 4\n/BS <</W 0 /S /S>>\n/DA (/Helv ${fontSize} Tf 0.071 0.149 0.2 rg)\n/V ()\n/DV ()\n/P ${pageId} 0 R${aaStr}>>`;
    }
    addObj(id, dict);
    allWidgetIds.push(id);
    pageWidgetIds[pIdx].push(id);
  }

  const acroFormId = allocId();
  const allRefs = allWidgetIds.map(id => `${id} 0 R`).join(' ');
  addObj(acroFormId, `<</Fields [${allRefs}]\n/NeedAppearances true\n/DR <</Font <</Helv ${helvId} 0 R /HelvB ${helvBId} 0 R /ZaDb ${zadbId} 0 R>>>>\n/DA (/Helv 8.2 Tf 0.071 0.149 0.2 rg)>>`);

  for (let pIdx = 0; pIdx < pageIds.length; pIdx++) {
    const pid = pageIds[pIdx];
    const pRefs = pageWidgetIds[pIdx].map(id => `${id} 0 R`).join(' ');
    let pageStr = objects[pid].toString('latin1');
    if (pageStr.includes('/Annots')) {
      pageStr = pageStr.replace(/\/Annots\s*\[[^\]]*\]/, `/Annots [${pRefs}]\n/Tabs /R`);
    } else {
      pageStr = pageStr.replace(/>>\s*endobj$/, `\n/Annots [${pRefs}]\n/Tabs /R>>\nendobj`);
    }
    objects[pid] = Buffer.from(pageStr, 'latin1');
  }

  let rootStr = objects[rootId].toString('latin1');
  rootStr = rootStr.replace(/>>\s*endobj$/, `\n/AcroForm ${acroFormId} 0 R\n/Names ${namesId} 0 R>>\nendobj`);
  objects[rootId] = Buffer.from(rootStr, 'latin1');

  const chunks = [];
  let pos = 0;
  const pushBuf = (b) => { chunks.push(b); pos += b.length; };
  pushBuf(Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2D, 0x31, 0x2E, 0x34, 0x0A, 0x25, 0xE2, 0xE3, 0xCF, 0xD3, 0x0A]));
  if (mark) pushBuf(Buffer.from(`${MARK_PREFIX}${mark}\n`, 'latin1'));
  const totalObjs = nextId;
  const offsets = Array.from({ length: totalObjs }, () => 0);
  for (let id = 1; id < totalObjs; id++) {
    if (objects[id]) { offsets[id] = pos; pushBuf(objects[id]); pushBuf(Buffer.from('\n', 'latin1')); }
  }
  const newXref = pos;
  let x = `xref\n0 ${totalObjs}\n0000000000 65535 f \n`;
  for (let id = 1; id < totalObjs; id++) {
    x += objects[id] ? `${String(offsets[id]).padStart(10, '0')} 00000 n \n` : `0000000000 65535 f \n`;
  }
  x += `trailer\n<</Size ${totalObjs}\n/Root ${rootId} 0 R`;
  if (infoId > 0) x += `\n/Info ${infoId} 0 R`;
  x += `>>\nstartxref\n${newXref}\n%%EOF\n`;
  pushBuf(Buffer.from(x, 'latin1'));
  return Buffer.concat(chunks);
}

// Da un prompt amministratore Edge e Chrome si rilanciano senza quei diritti e l'output andrebbe perso
const BROWSER_ARGS = ['--do-not-de-elevate', '--headless=new', '--disable-gpu', '--no-sandbox'];
// Windows la passa a ciò che si apre da un collegamento, come Wattly.exe: Edge con questa variabile si rilancia, e l'output andrebbe perso
const BROWSER_ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toUpperCase() !== '__COMPAT_LAYER'));

function buildOne(browser, name, htmlContent, outPath, jsCode, mark) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moduli-v3-'));
  const htmlPath = path.join(tmpDir, `${name}.html`);
  const rawPdfPath = path.join(tmpDir, `${name}-raw.pdf`);
  fs.writeFileSync(htmlPath, htmlContent, 'utf8');
  const fileUrl = 'file:///' + htmlPath.replace(/\\/g, '/');

  try {
    const dom = execFileSync(browser, [
      ...BROWSER_ARGS, '--virtual-time-budget=2000', '--dump-dom', fileUrl
    ], { encoding: 'utf8', maxBuffer: 25 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], env: BROWSER_ENV });

    const m = dom.match(/<script id="__MEASURE_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
    if (!m) throw new Error(`Impossibile estrarre coordinate DOM per ${name}`);
    const measureData = JSON.parse(m[1]);
    if (measureData.issues && measureData.issues.length > 0) {
      throw new Error(`Problemi layout in ${name}:\n  - ` + measureData.issues.join('\n  - '));
    }

    execFileSync(browser, [
      ...BROWSER_ARGS, '--no-pdf-header-footer', `--print-to-pdf=${rawPdfPath}`, fileUrl
    ], { stdio: 'pipe', env: BROWSER_ENV });

    const rawPdfBuf = fs.readFileSync(rawPdfPath);
    const pageMatches = rawPdfBuf.toString('latin1').match(/\/Type\s*\/Page\b/g);
    if (!pageMatches || pageMatches.length !== 2) {
      throw new Error(`ERRORE PAGINE in ${name}: attese 2 pagine A4, trovate ${pageMatches ? pageMatches.length : 0}`);
    }

    const finalPdf = injectAcroForm(rawPdfBuf, measureData, jsCode, mark);
    // Written aside, then renamed: stopping halfway never leaves a truncated template
    fs.writeFileSync(`${outPath}.tmp`, finalPdf);
    fs.renameSync(`${outPath}.tmp`, outPath);
    return { size: finalPdf.length, widgets: measureData.items.length, pages: pageMatches.length };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

const DEFAULT_CONFIG = {
  agencyName: '',
  subtitle: 'SCHEDA UNIVERSALE RACCOLTA DATI LUCE & GAS',
  versionLabel: '3.0',
  defaultFooterNote: 'Modulo universale raccolta dati conforme ai requisiti dei mandanti Energia & Gas.'
};

/** PDF comment that says which version of this program made the template. */
const MARK_PREFIX = '%WattlyForm ';

/**
 * Fingerprint of the form made by this version of the program (fields, layout, scripts). The header is not part of it:
 * changing the header does not make a template old, changing the program does.
 */
export function formFingerprint() {
  const parts = [buildPrivatiHtml(DEFAULT_CONFIG), buildCondominiHtml(DEFAULT_CONFIG), buildBusinessHtml(DEFAULT_CONFIG), buildPdfValidationJs(getBelfioreTableString()), injectAcroForm.toString()];
  return crypto.createHash('sha256').update(parts.join('\n').replace(/\r\n/g, '\n')).digest('hex').slice(0, 16);
}

/** Fingerprint written in a template; empty when the file is missing or was made before fingerprints existed. */
export function templateFingerprint(filePath) {
  let fd;
  try { fd = fs.openSync(filePath, 'r'); } catch { return ''; }
  try {
    const head = Buffer.alloc(256);
    const n = fs.readSync(fd, head, 0, head.length, 0);
    return head.toString('latin1', 0, n).match(/%WattlyForm ([0-9a-f]{16})/)?.[1] || '';
  } finally {
    fs.closeSync(fd);
  }
}

/** Header saved in Settings; empty without a database (the standard header is used). */
function savedConfig() {
  const file = path.join(DATA_DIR, 'wattly.db');
  if (!fs.existsSync(file)) return {};
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout = 5000;');
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'pdf_template_settings'").get()) return {};
    return db.prepare(`SELECT agency_name AS agencyName, subtitle, version_label AS versionLabel, default_footer_note AS defaultFooterNote
      FROM pdf_template_settings LIMIT 1`).get() || {};
  } finally {
    db.close();
  }
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function buildUniversalTemplates(customConfig = {}, templatesDir = TEMPLATES_DIR) {
  fs.mkdirSync(templatesDir, { recursive: true });
  const cfg = Object.fromEntries(Object.entries(DEFAULT_CONFIG).map(([k, v]) => [k, esc(customConfig[k] || v)]));
  const browser = findBrowser();
  const belfTable = getBelfioreTableString();
  const jsCode = buildPdfValidationJs(belfTable);
  const mark = formFingerprint();
  const privOut = path.join(templatesDir, 'modulo-privati-luce-gas-v3.pdf');
  const condOut = path.join(templatesDir, 'modulo-condomini-luce-gas-v3.pdf');
  const busOut = path.join(templatesDir, 'modulo-business-luce-gas-v3.pdf');

  const privInfo = buildOne(browser, 'privati-v3', buildPrivatiHtml(cfg), privOut, jsCode, mark);
  const condInfo = buildOne(browser, 'condomini-v3', buildCondominiHtml(cfg), condOut, jsCode, mark);
  const busInfo = buildOne(browser, 'business-v3', buildBusinessHtml(cfg), busOut, jsCode, mark);
  return { privOut, condOut, busOut, privInfo, condInfo, busInfo };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  // Stesso controllo di db/connection.ts: una cartella dati creata qui farebbe credere persi i dati e bloccherebbe il ripristino
  if (!fs.existsSync(DATA_DIR) && ['pronto', 'in_corso'].some((s) => fs.existsSync(`${DATA_DIR}_ripristino_${s}`))) {
    console.error('Un ripristino si è interrotto e la cartella dei dati manca: i moduli non si creano ora. Rilanciare lo stesso comando di ripristino, poi riprovare.');
    process.exit(1);
  }
  const res = buildUniversalTemplates(savedConfig());
  console.log('[OK] Template PDF v3.0 generati:', JSON.stringify(res));
}
