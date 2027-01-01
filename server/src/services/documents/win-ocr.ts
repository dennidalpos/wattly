/**
 * OCR locale on-demand con coordinate delle parole per rendere selezionabile il testo su immagini e PDF scansionati.
 * - Su Windows usa WinRT `Windows.Media.Ocr` tramite `powershell.exe` 5.1 (offline, veloce, lingua `it-IT`).
 * - Fallback automatico a `tesseract.js` (`@tesseract.js-data/ita`) su altri OS o se WinRT non è disponibile.
 */
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCanvas, ImageData, loadImage } from '@napi-rs/canvas';
import { heicPreview } from '../files/heic-preview.js';
import { ocrDocument } from './ocr.js';

export interface OcrWordBox {
  text: string;
  xPct: number;
  yPct: number;
  wPct: number;
  hPct: number;
}

export interface QuickCopyChip {
  label: string;
  value: string;
}

export interface SinglePageOcrResult {
  text: string;
  page: number;
  totalPages: number;
  words: OcrWordBox[];
  chips: QuickCopyChip[];
  engine: 'windows-ocr' | 'pdf-text' | 'tesseract';
}

const MAX_PIXELS = 80_000_000;
const WIN_OCR_SCRIPT = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics, ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Globalization, ContentType=WindowsRuntime]
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
function Await($WinRtTask, $ResultType) {
  $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
  $netTask = $asTask.Invoke($null, @($WinRtTask))
  $netTask.Wait(-1) | Out-Null
  return $netTask.Result
}
$imgPath = $env:WATTLY_OCR_PATH
$file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($imgPath)) ([Windows.Storage.StorageFile])
$stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$lang = New-Object Windows.Globalization.Language('it-IT')
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
if (-not $engine) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }
if (-not $engine) { throw 'Nessun motore OCR Windows disponibile' }
$res = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
$w = [double]$bitmap.PixelWidth
$h = [double]$bitmap.PixelHeight
$words = @()
$lines = @()
foreach ($line in $res.Lines) {
  $lines += $line.Text
  foreach ($word in $line.Words) {
    $r = $word.BoundingRect
    $words += @{
      text = $word.Text
      xPct = [Math]::Round($r.X / $w, 5)
      yPct = [Math]::Round($r.Y / $h, 5)
      wPct = [Math]::Round($r.Width / $w, 5)
      hPct = [Math]::Round($r.Height / $h, 5)
    }
  }
}
$stream.Dispose()
@{ text = ($lines -join "\`n"); words = $words } | ConvertTo-Json -Depth 4 -Compress
`.trim();

/** Estrae chip copia-rapida (CF, P.IVA, POD, PDR, IBAN, Email, Telefono, Date, N° Doc) da un testo OCR o PDF. */
export function extractQuickCopyFields(text: string): QuickCopyChip[] {
  const seen = new Set<string>();
  const chips: QuickCopyChip[] = [];
  const push = (label: string, raw: string) => {
    const value = raw.trim().replace(/\s+/g, label === 'IBAN' ? '' : ' ');
    const key = `${label}:${value.toUpperCase()}`;
    if (!value || seen.has(key)) return;
    seen.add(key);
    chips.push({ label, value });
  };
  const src = String(text || '');
  for (const m of src.matchAll(/\b([A-Z]{6}\d{2}[A-EHLMPRST]\d{2}[A-Z]\d{3}[A-Z])\b/gi)) {
    push('CF', m[1]!.toUpperCase());
  }
  for (const m of src.matchAll(/\b(IT\s*(?:\d{3}\s*E\s*\d{8}[A-Z0-9]?|002\s*E\s*\d{7}[A-Z]))\b/gi)) {
    push('POD', m[1]!.replace(/\s+/g, '').toUpperCase());
  }
  for (const m of src.matchAll(/\b(IT\s*\d{2}\s*[A-Z]\s*(?:[A-Z0-9]\s*){22})\b/gi)) {
    const clean = m[1]!.replace(/\s+/g, '').toUpperCase();
    if (clean.length === 27) push('IBAN', clean);
  }
  for (const m of src.matchAll(/(?:PDR|PUNTO DI RICONSEGNA)[^\d]{0,12}(\d{14})\b/gi)) {
    push('PDR', m[1]!);
  }
  for (const m of src.matchAll(/(?:P\.?\s*IVA|PARTITA\s+IVA)[^\d]{0,12}(\d{11})\b/gi)) {
    push('P.IVA', m[1]!);
  }
  for (const m of src.matchAll(/\b([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})\b/g)) {
    push('Email', m[1]!.toLowerCase());
  }
  for (const m of src.matchAll(/\b((?:\+39\s*)?3\d{2}[\s.-]?\d{6,7}|0\d{1,3}[\s.-]?\d{5,8})\b/g)) {
    push('Tel', m[1]!.replace(/[\s.-]+/g, ''));
  }
  for (const m of src.matchAll(/\b([A-Z]{2}\d{5}[A-Z]{2})\b/g)) {
    push('N° Doc', m[1]!);
  }
  for (const m of src.matchAll(/\b(0?[1-9]|[12]\d|3[01])[/.-](0?[1-9]|1[0-2])[/.-](19\d{2}|20\d{2})\b/g)) {
    push('Data', `${m[1]!.padStart(2, '0')}/${m[2]!.padStart(2, '0')}/${m[3]!}`);
  }
  return chips.slice(0, 24);
}

async function toPngBuffer(input: Uint8Array, ext: string): Promise<{ png: Buffer; width: number; height: number }> {
  let raw: Buffer = Buffer.from(input);
  if (ext === '.heic') {
    const tmpHeic = path.join(os.tmpdir(), `wattly_heic_${crypto.randomBytes(6).toString('hex')}.heic`);
    fs.writeFileSync(tmpHeic, raw);
    try {
      raw = Buffer.from(await heicPreview(tmpHeic));
    } finally {
      fs.rmSync(tmpHeic, { force: true });
    }
  }
  const img = await loadImage(raw);
  if (!(img.width > 0 && img.height > 0) || img.width * img.height > MAX_PIXELS) {
    throw new Error('Immagine troppo grande o non valida per la lettura OCR.');
  }
  const longSide = Math.max(img.width, img.height);
  const scale = longSide < 1200 ? Math.min(2, 1600 / longSide) : longSide > 2800 ? 2800 / longSide : 1;
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  return { png: canvas.toBuffer('image/png'), width: w, height: h };
}

function runWindowsOcr(pngPath: string): Promise<{ text: string; words: OcrWordBox[] }> {
  return new Promise((resolve, reject) => {
    const sysRoot = process.env.SystemRoot || 'C:\\Windows';
    const psExe = path.join(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const cmd = fs.existsSync(psExe) ? psExe : 'powershell.exe';
    execFile(
      cmd,
      // Senza -ExecutionPolicy Bypass: riguarda solo i file .ps1, e insospettisce gli antivirus
      ['-NoProfile', '-NonInteractive', '-Command', WIN_OCR_SCRIPT],
      {
        env: { ...process.env, WATTLY_OCR_PATH: pngPath },
        timeout: 90_000,
        maxBuffer: 10 * 1024 * 1024
      },
      (err, stdout) => {
        if (err) { reject(err); return; }
        try {
          const parsed = JSON.parse(String(stdout || '').trim()) as { text?: string; words?: OcrWordBox[] };
          resolve({
            text: String(parsed.text || ''),
            words: Array.isArray(parsed.words) ? parsed.words.filter((w) => w && w.text) : []
          });
        } catch (e) {
          reject(e);
        }
      }
    );
  });
}

async function runImageOcr(png: Buffer, origBytes: Uint8Array, ext: string): Promise<{ text: string; words: OcrWordBox[]; engine: 'windows-ocr' | 'tesseract' }> {
  if (process.platform === 'win32') {
    const tmpPng = path.join(os.tmpdir(), `wattly_ocr_${crypto.randomBytes(6).toString('hex')}.png`);
    fs.writeFileSync(tmpPng, png);
    try {
      const r = await runWindowsOcr(tmpPng);
      return { ...r, engine: 'windows-ocr' };
    } catch (err) {
      // Fallback a tesseract.js locale se WinRT OCR non è disponibile. Il motivo va nel registro, senza testo del documento.
      const e = err as { killed?: boolean; message?: string };
      console.warn('[OCR Windows] non disponibile, passo a Tesseract:', e?.killed ? 'tempo scaduto (90s)' : e?.message || String(err));
    } finally {
      fs.rmSync(tmpPng, { force: true });
    }
  }
  const fallback = await ocrDocument(origBytes, ext);
  return { text: fallback.text.replace(/^=== PAG \d+ ===\n?/, ''), words: [], engine: 'tesseract' };
}

/**
 * Esegue la lettura testo (nativo PDF o OCR locale) su una singola pagina di PDF o su un'immagine.
 * Per i PDF `pageNumber` è 1-based.
 */
export async function ocrSinglePage(filePath: string, originalName: string, pageNumber = 1): Promise<SinglePageOcrResult> {
  const ext = path.extname(originalName || filePath).toLowerCase();
  const data = new Uint8Array(fs.readFileSync(filePath));

  if (ext === '.pdf') {
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const task = getDocument({ data, verbosity: 0, useSystemFonts: false });
    try {
      const doc = await task.promise;
      const totalPages = doc.numPages;
      const pageIdx = Math.max(1, Math.min(totalPages, Math.round(pageNumber) || 1));
      const page = await doc.getPage(pageIdx);
      const tc = await page.getTextContent();
      const nativeText = tc.items
        .map((it) => ('str' in it ? it.str : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();

      if (nativeText.length >= 40) {
        const vp = page.getViewport({ scale: 1 });
        const words: OcrWordBox[] = [];
        for (const it of tc.items) {
          if (!('str' in it) || !it.str.trim()) continue;
          const x = Math.max(0, Math.min(0.99, it.transform[4] / vp.width));
          const h = Math.max(8, Math.abs(it.height || it.transform[3] || 10));
          const y = Math.max(0, Math.min(0.99, (vp.height - it.transform[5] - h) / vp.height));
          const w = Math.max(0.005, Math.min(1 - x, (it.width || 20) / vp.width));
          words.push({ text: it.str, xPct: x, yPct: y, wPct: w, hPct: Math.min(1 - y, h / vp.height) });
        }
        page.cleanup();
        return {
          text: nativeText,
          page: pageIdx,
          totalPages,
          words,
          chips: extractQuickCopyFields(nativeText),
          engine: 'pdf-text'
        };
      }

      // Pagina scansionata: renderizza in PNG ad alta risoluzione e applica OCR locale
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(3.2, 2200 / Math.max(base.width, base.height));
      const vp = page.getViewport({ scale });
      const canvas = createCanvas(Math.ceil(vp.width), Math.ceil(vp.height));
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas: canvas as any, canvasContext: ctx as any, viewport: vp, background: '#ffffff' }).promise;
      page.cleanup();
      const png = canvas.toBuffer('image/png');
      const r = await runImageOcr(png, png, '.png');
      return {
        text: r.text,
        page: pageIdx,
        totalPages,
        words: r.words,
        chips: extractQuickCopyFields(r.text),
        engine: r.engine
      };
    } finally {
      await task.destroy();
    }
  }

  // Immagine (JPG, PNG, WebP, BMP, HEIC)
  const { png } = await toPngBuffer(data, ext);
  const r = await runImageOcr(png, data, ext);
  return {
    text: r.text,
    page: 1,
    totalPages: 1,
    words: r.words,
    chips: extractQuickCopyFields(r.text),
    engine: r.engine
  };
}

/** Compatibilità per eventuali test che decodificano raw RGBA */
export { ImageData };
