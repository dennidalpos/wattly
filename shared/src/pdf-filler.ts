// Motore puro JS per compilare istantaneamente un template PDF 1.4 con AcroForm preservando editabilità e JS

/** Caratteri di Windows-1252 fuori da Latin-1 (apostrofi e virgolette tipografiche, trattini, €…). */
const WIN1252_EXTRA: Record<number, number> = {
  0x80: 0x20AC, 0x82: 0x201A, 0x83: 0x0192, 0x84: 0x201E, 0x85: 0x2026,
  0x86: 0x2020, 0x87: 0x2021, 0x88: 0x02C6, 0x89: 0x2030, 0x8A: 0x0160,
  0x8B: 0x2039, 0x8C: 0x0152, 0x8E: 0x017D, 0x91: 0x2018, 0x92: 0x2019,
  0x93: 0x201C, 0x94: 0x201D, 0x95: 0x2022, 0x96: 0x2013, 0x97: 0x2014,
  0x98: 0x02DC, 0x99: 0x2122, 0x9A: 0x0161, 0x9B: 0x203A, 0x9C: 0x0153,
  0x9E: 0x017E, 0x9F: 0x0178
};
/** Virgolette e apostrofo come li salva Acrobat (PDFDocEncoding): in Windows-1252 questi codici non esistono. */
const ACROBAT_QUOTES: Record<number, number> = { 0x8D: 0x201C, 0x8F: 0x2018, 0x90: 0x2019 };
const WIN1252_CHARS = new Set(Object.values(WIN1252_EXTRA));

function encodePdfText(str: string): string {
  const codes: number[] = [];
  // NFC: un accento scritto come segno a parte (testi copiati da un Mac) torna una lettera sola
  for (const ch of str.normalize('NFC')) {
    if (ch === '\r') continue;
    let code = ch === '\n' ? 13 : ch.codePointAt(0)!;
    if (code > 255 && !WIN1252_CHARS.has(code)) {
      // Lettera con un segno assente nel carattere del modulo (ć, ș…): si scrive la lettera semplice
      const plain = ch.normalize('NFD').charCodeAt(0);
      code = plain < 256 ? plain : 63;
    }
    codes.push(code);
  }
  // Fuori da ASCII e lettere accentate i lettori PDF usano una tabella diversa da Windows-1252 (’ diventava ™): si scrive in UTF-16
  if (codes.some((code) => code > 255 || (code > 126 && code < 161) || code === 173)) {
    return `<FEFF${codes.map((code) => code.toString(16).toUpperCase().padStart(4, '0')).join('')}>`;
  }
  let out = '(';
  for (const code of codes) {
    if (code === 40 || code === 41 || code === 92) {
      out += '\\' + String.fromCharCode(code);
    } else if (code < 32 || code > 126) {
      out += '\\' + code.toString(8).padStart(3, '0');
    } else {
      out += String.fromCharCode(code);
    }
  }
  return out + ')';
}

function bytesToStr(u8: Uint8Array): string {
  let s = '';
  const chunk = 0x8000;
  for (let i = 0; i < u8.length; i += chunk) {
    s += String.fromCharCode.apply(null, Array.from(u8.subarray(i, i + chunk)));
  }
  return s;
}

function strToBytes(s: string): Uint8Array {
  const u8 = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i) & 0xFF;
  return u8;
}

export function fillPdfTemplateBytes(
  templateBytes: Uint8Array,
  fieldValues: Record<string, string>,
  checkboxStates: Record<string, boolean>,
  invalidFields: Record<string, boolean> = {},
  validFields: Record<string, boolean> = {}
): Uint8Array {
  const raw = bytesToStr(templateBytes);
  const sxIdx = raw.lastIndexOf('startxref');
  const sxMatch = raw.substring(sxIdx).match(/startxref\s+(\d+)/);
  if (!sxMatch) throw new Error('Template PDF non valido: startxref mancante');
  const xrefOffset = parseInt(sxMatch[1], 10);
  const trailerIdx = raw.indexOf('trailer', xrefOffset);
  const trailerSec = raw.substring(trailerIdx);
  const rootMatch = trailerSec.match(/\/Root\s+(\d+)\s+0\s+R/);
  if (!rootMatch) throw new Error('Template PDF non valido: /Root mancante');
  const rootId = parseInt(rootMatch[1], 10);
  const infoM = trailerSec.match(/\/Info\s+(\d+)\s+0\s+R/);
  const infoId = infoM ? parseInt(infoM[1], 10) : -1;

  const xrefText = raw.substring(xrefOffset, trailerIdx);
  const entries: Array<[number, number]> = [];
  let curId = 0;
  let inSub = false;
  for (const line of xrefText.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t === 'xref') continue;
    const hdr = t.match(/^(\d+)\s+(\d+)$/);
    if (hdr) { curId = parseInt(hdr[1], 10); inSub = true; continue; }
    if (inSub) {
      const ent = t.match(/^(\d{10})\s+\d{5}\s+([fn])$/);
      if (ent) {
        if (ent[2] === 'n') entries.push([curId, parseInt(ent[1], 10)]);
        curId++;
      }
    }
  }
  entries.sort((a, b) => a[1] - b[1]);

  const objects: Record<number, Uint8Array> = {};
  let maxId = 0;
  for (let i = 0; i < entries.length; i++) {
    const id = entries[i][0];
    if (id > maxId) maxId = id;
    const start = entries[i][1];
    let end = (i + 1 < entries.length) ? entries[i + 1][1] : xrefOffset;
    while (end > start && (templateBytes[end - 1] === 10 || templateBytes[end - 1] === 13 || templateBytes[end - 1] === 32)) end--;
    let objBytes = templateBytes.subarray(start, end);
    const objStr = bytesToStr(objBytes);

    if (!objStr.includes('\nstream\n') && objStr.includes('/Subtype /Widget')) {
      const tM = objStr.match(/\/T \(([^)]+)\)/);
      if (tM) {
        const fname = tM[1];
        let updated = objStr;
        if (objStr.includes('/FT /Btn')) {
          if (checkboxStates[fname]) {
            updated = updated.replace('/V /Off', '/V /Yes').replace('/AS /Off', '/AS /Yes');
          }
        } else if (objStr.includes('/FT /Tx')) {
          if (fname.startsWith('_hint_')) {
            const target = fname.substring(6);
            const isNarrow = target.includes('prov') || target.includes('_cap') || target.includes('pot_') || target.includes('potenza_') ||
              target.includes('spesa_') || target.includes('lettura') || target.includes('consumo') ||
              target.includes('ateco') || target.includes('sdi') || target.includes('nascita_aaaa') ||
              target.includes('rilascio_aaaa') || target.includes('scadenza_aaaa') || target.includes('mese_anno') ||
              target.includes('visura_') || target.includes('permesso_scad');
            if (invalidFields[target]) {
              updated = updated.replace('/V ()', '/V (' + (isNarrow ? 'Err' : 'Non valido') + ')');
            } else if (validFields[target]) {
              updated = updated.replace('/V ()', '/V (' + (isNarrow ? 'OK' : 'Valido') + ')');
              updated = updated.replace('0.725 0.11 0.11 rg', '0.082 0.502 0.239 rg');
            }
          } else if (fieldValues[fname] !== undefined && fieldValues[fname] !== '') {
            // Funzione e non testo: in un testo di sostituzione "$" avrebbe un significato speciale
            updated = updated.replace('/V ()', () => '/V ' + encodePdfText(String(fieldValues[fname])));
            if (invalidFields[fname]) {
              updated = updated.replace('0.071 0.149 0.2 rg', '0.725 0.11 0.11 rg');
            }
          }
        }
        if (updated !== objStr) objBytes = strToBytes(updated);
      }
    }
    objects[id] = objBytes;
  }

  const chunks: Uint8Array[] = [];
  let pos = 0;
  function pushBytes(u8: Uint8Array) { chunks.push(u8); pos += u8.length; }
  function pushStr(s: string) { pushBytes(strToBytes(s)); }

  pushBytes(new Uint8Array([37, 80, 68, 70, 45, 49, 46, 52, 10, 37, 0xE2, 0xE3, 0xCF, 0xD3, 10]));

  const offsets = Array.from({ length: maxId + 1 }, () => 0);
  for (let id = 1; id <= maxId; id++) {
    if (objects[id]) {
      offsets[id] = pos;
      pushBytes(objects[id]);
      pushBytes(new Uint8Array([10]));
    }
  }

  const newXrefOffset = pos;
  let x = 'xref\n0 ' + (maxId + 1) + '\n0000000000 65535 f \n';
  for (let id = 1; id <= maxId; id++) {
    if (objects[id]) x += String(offsets[id]).padStart(10, '0') + ' 00000 n \n';
    else x += '0000000000 65535 f \n';
  }
  x += 'trailer\n<</Size ' + (maxId + 1) + '\n/Root ' + rootId + ' 0 R';
  if (infoId > 0) x += '\n/Info ' + infoId + ' 0 R';
  x += '>>\nstartxref\n' + newXrefOffset + '\n%%EOF\n';
  pushStr(x);

  const total = new Uint8Array(pos);
  let off = 0;
  for (const c of chunks) { total.set(c, off); off += c.length; }
  return total;
}

// --- Parser inverso puro JS per leggere AcroForm da PDF Universale v3.0 (inclusi incremental updates e ObjStm) ---

function decodeBytesWin1252(bytes: number[]): string {
  if (bytes.length >= 2 && bytes[0] === 0xFE && bytes[1] === 0xFF) {
    let u = '';
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      u += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
    }
    return u;
  }
  let out = '';
  for (const b of bytes) {
    out += String.fromCharCode(WIN1252_EXTRA[b] ?? ACROBAT_QUOTES[b] ?? b);
  }
  return out;
}

function decodePdfLiteralString(inner: string): string {
  const bytes: number[] = [];
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch !== '\\') {
      bytes.push(inner.charCodeAt(i) & 0xFF);
      continue;
    }
    i++;
    if (i >= inner.length) break;
    const esc = inner[i];
    if (esc === 'n') bytes.push(10);
    else if (esc === 'r') bytes.push(13);
    else if (esc === 't') bytes.push(9);
    else if (esc === 'b') bytes.push(8);
    else if (esc === 'f') bytes.push(12);
    else if (esc === '\r') {
      if (inner[i + 1] === '\n') i++;
    } else if (esc === '\n') {
      // line continuation ignored
    } else if (esc >= '0' && esc <= '7') {
      let oct = esc;
      if (inner[i + 1] >= '0' && inner[i + 1] <= '7') { oct += inner[++i]; }
      if (inner[i + 1] >= '0' && inner[i + 1] <= '7') { oct += inner[++i]; }
      bytes.push(parseInt(oct, 8) & 0xFF);
    } else {
      bytes.push(esc.charCodeAt(0) & 0xFF);
    }
  }
  return decodeBytesWin1252(bytes);
}

function decodePdfHexString(hex: string): string {
  const clean = hex.replace(/\s+/g, '');
  const bytes: number[] = [];
  for (let i = 0; i < clean.length; i += 2) {
    const pair = clean.slice(i, i + 2).padEnd(2, '0');
    const n = parseInt(pair, 16);
    if (!isNaN(n)) bytes.push(n);
  }
  return decodeBytesWin1252(bytes);
}

interface PdfDictVal {
  type: 'lit' | 'hex' | 'name' | 'dict' | 'arr' | 'raw';
  raw: string;
}

function parseTopLevelPdfDict(objBody: string): Record<string, PdfDictVal> {
  const result: Record<string, PdfDictVal> = {};
  const streamIdx = objBody.search(/\r?\nstream\r?\n/);
  const head = streamIdx >= 0 ? objBody.slice(0, streamIdx) : objBody;
  const start = head.indexOf('<<');
  if (start < 0) return result;

  let i = start + 2;
  const n = head.length;

  const skipWs = () => {
    while (i < n) {
      const c = head[i];
      if (c === ' ' || c === '\t' || c === '\r' || c === '\n' || c === '\f' || c === '\0') { i++; continue; }
      if (c === '%') {
        while (i < n && head[i] !== '\n' && head[i] !== '\r') i++;
        continue;
      }
      break;
    }
  };

  const readName = (): string => {
    i++; // skip '/'
    let name = '';
    while (i < n) {
      const c = head[i];
      if (/[\s<>()[\]{}/]/.test(c)) break;
      name += c;
      i++;
    }
    return name;
  };

  const readLiteral = (): string => {
    i++; // skip '('
    let depth = 1;
    const startPos = i;
    while (i < n && depth > 0) {
      const c = head[i];
      if (c === '\\') { i += 2; continue; }
      if (c === '(') depth++;
      else if (c === ')') {
        depth--;
        if (depth === 0) {
          const out = head.slice(startPos, i);
          i++;
          return out;
        }
      }
      i++;
    }
    return head.slice(startPos, i);
  };

  const readBalanced = (openCh: string): string => {
    const startPos = i;
    let depth = 0;
    while (i < n) {
      const c = head[i];
      if (c === '(') { readLiteral(); continue; }
      if (openCh === '<<' && c === '<' && head[i + 1] === '<') { depth++; i += 2; continue; }
      if (openCh === '<<' && c === '>' && head[i + 1] === '>') {
        depth--; i += 2;
        if (depth <= 0) return head.slice(startPos, i);
        continue;
      }
      if (openCh === '[' && c === '[') { depth++; i++; continue; }
      if (openCh === '[' && c === ']') {
        depth--; i++;
        if (depth <= 0) return head.slice(startPos, i);
        continue;
      }
      i++;
    }
    return head.slice(startPos, i);
  };

  while (i < n) {
    skipWs();
    if (i >= n) break;
    if (head[i] === '>' && head[i + 1] === '>') break;
    if (head[i] !== '/') { i++; continue; }
    const key = readName();
    skipWs();
    if (i >= n || (head[i] === '>' && head[i + 1] === '>')) break;

    if (head[i] === '(') {
      result[key] = { type: 'lit', raw: readLiteral() };
    } else if (head[i] === '<' && head[i + 1] === '<') {
      result[key] = { type: 'dict', raw: readBalanced('<<') };
    } else if (head[i] === '<') {
      i++;
      const hexStart = i;
      while (i < n && head[i] !== '>') i++;
      result[key] = { type: 'hex', raw: head.slice(hexStart, i) };
      if (head[i] === '>') i++;
    } else if (head[i] === '[') {
      result[key] = { type: 'arr', raw: readBalanced('[') };
    } else if (head[i] === '/') {
      result[key] = { type: 'name', raw: readName() };
    } else {
      const tokStart = i;
      while (i < n) {
        if (head[i] === '/' || head[i] === '<' || head[i] === '[' || head[i] === '(' || (head[i] === '>' && head[i + 1] === '>')) break;
        i++;
      }
      result[key] = { type: 'raw', raw: head.slice(tokStart, i).trim() };
    }
  }
  return result;
}

function decodeDictValText(v?: PdfDictVal): string {
  if (!v) return '';
  if (v.type === 'lit') return decodePdfLiteralString(v.raw);
  if (v.type === 'hex') return decodePdfHexString(v.raw);
  if (v.type === 'name') return v.raw;
  return '';
}

interface ParsedPdfFormResult {
  mode: 'privati' | 'condomini' | 'business';
  values: Record<string, string>;
  checkboxes: Record<string, boolean>;
  fieldCount: number;
}

export function extractPdfFormFields(
  pdfBytes: Uint8Array,
  inflateFn?: (compressed: Uint8Array) => Uint8Array
): ParsedPdfFormResult {
  const raw = bytesToStr(pdfBytes);
  const objects = new Map<number, string>();
  const position = new Map<number, number>();

  // Scan all objects in file order so incremental updates overwrite earlier revisions
  const objRe = /(?:^|[\r\n])\s*(\d+)\s+\d+\s+obj\b([\s\S]*?)\bendobj\b/g;
  let m: RegExpExecArray | null;
  while ((m = objRe.exec(raw)) !== null) {
    const id = parseInt(m[1], 10);
    objects.set(id, m[2]);
    position.set(id, m.index);
  }

  // Optional ObjStm decompression if inflateFn is provided
  if (inflateFn) {
    for (const [stmId, body] of Array.from(objects.entries())) {
      const stmPosition = position.get(stmId)!;
      const dict = parseTopLevelPdfDict(body);
      if (dict.Type?.type === 'name' && dict.Type.raw === 'ObjStm' && dict.First?.type === 'raw') {
        const firstOffset = parseInt(dict.First.raw, 10);
        // L'a capo prima di "endstream" resta: toglierlo può togliere l'ultimo byte compresso, e in più non dà fastidio
        const sMatch = body.match(/stream\r?\n([\s\S]*?)endstream/);
        if (sMatch && !isNaN(firstOffset)) {
          try {
            let streamBytes = strToBytes(sMatch[1]);
            if (dict.Filter?.raw?.includes('FlateDecode')) {
              streamBytes = inflateFn(streamBytes);
            }
            const stmText = bytesToStr(streamBytes);
            const hdrNums = stmText.slice(0, firstOffset).trim().split(/\s+/).map((x) => parseInt(x, 10));
            for (let k = 0; k + 1 < hdrNums.length; k += 2) {
              const objId = hdrNums[k];
              const relOff = firstOffset + hdrNums[k + 1];
              const nextOff = (k + 3 < hdrNums.length) ? (firstOffset + hdrNums[k + 3]) : stmText.length;
              // Vale la versione scritta più avanti nel file: è quella dell'ultimo salvataggio
              if (stmPosition > (position.get(objId) ?? -1)) {
                objects.set(objId, stmText.slice(relOff, nextOff));
                position.set(objId, stmPosition);
              }
            }
          } catch {
            // Ignore malformed compressed object stream
          }
        }
      }
    }
  }

  const parsedDicts = new Map<number, Record<string, PdfDictVal>>();
  for (const [id, body] of objects.entries()) {
    if (body.includes('/T ') || body.includes('/T(') || body.includes('/FT') || body.includes('/Widget')) {
      parsedDicts.set(id, parseTopLevelPdfDict(body));
    }
  }

  const resolveFieldChain = (dict: Record<string, PdfDictVal>) => {
    let tVal = dict.T;
    let ftVal = dict.FT;
    let vVal = dict.V;
    let asVal = dict.AS;
    let cur = dict;
    for (let depth = 0; depth < 4 && cur.Parent?.type === 'raw'; depth++) {
      const refM = cur.Parent.raw.match(/^(\d+)\s+\d+\s+R/);
      if (!refM) break;
      const parent = parsedDicts.get(parseInt(refM[1], 10));
      if (!parent) break;
      if (!tVal && parent.T) tVal = parent.T;
      if (!ftVal && parent.FT) ftVal = parent.FT;
      if (!vVal && parent.V) vVal = parent.V;
      if (!asVal && parent.AS) asVal = parent.AS;
      cur = parent;
    }
    return { tVal, ftVal, vVal, asVal };
  };

  const values: Record<string, string> = {};
  const checkboxes: Record<string, boolean> = {};
  const seenNames = new Set<string>();

  for (const dict of parsedDicts.values()) {
    const isWidgetOrField =
      (dict.Subtype?.type === 'name' && dict.Subtype.raw === 'Widget') ||
      dict.FT?.type === 'name' ||
      Boolean(dict.T);
    if (!isWidgetOrField) continue;

    const { tVal, ftVal, vVal, asVal } = resolveFieldChain(dict);
    const fname = decodeDictValText(tVal).trim();
    if (!fname || fname.startsWith('_hint_')) continue;

    const ft = ftVal?.type === 'name' ? ftVal.raw : '';
    seenNames.add(fname);

    if (ft === 'Btn') {
      const state = vVal?.type === 'name' ? vVal.raw : (asVal?.type === 'name' ? asVal.raw : 'Off');
      const checked = Boolean(state && state !== 'Off');
      checkboxes[fname] = Boolean(checkboxes[fname]) || checked;
    } else if (ft === 'Tx' || (!ft && (vVal?.type === 'lit' || vVal?.type === 'hex'))) {
      const textVal = decodeDictValText(vVal).replace(/\r\n?/g, '\n').trim();
      if (textVal !== '' || values[fname] === undefined) {
        values[fname] = textVal;
      }
    }
  }

  const isCondomini =
    seenNames.has('condominio_con_amm') && !seenNames.has('partita_iva');
  const isBusiness =
    !isCondomini &&
    (seenNames.has('ragione_sociale') ||
      seenNames.has('partita_iva') ||
      seenNames.has('iban_aziendale') ||
      seenNames.has('sede_legale_via'));

  return {
    mode: isCondomini ? 'condomini' : isBusiness ? 'business' : 'privati',
    values,
    checkboxes,
    fieldCount: seenNames.size
  };
}
