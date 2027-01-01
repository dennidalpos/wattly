import {
  PDFCheckBox,
  PDFDict,
  PDFDocument,
  PDFDropdown,
  PDFFont,
  PDFName,
  PDFRadioGroup,
  PDFTextField,
  StandardFonts,
  PDFPage,
  degrees,
  rgb
} from 'pdf-lib';
import type { PdaData, PdaFieldSpec, PdaFillResult, PdaSource, PdaTemplate, PdaValue } from './pda-types.js';

function resolvePdaSource(src: PdaSource, data: PdaData): PdaValue {
  if (typeof src === 'function') return src(data);
  return data[src];
}

function asText(v: PdaValue): string {
  if (v === null || v === undefined || v === false) return '';
  if (v === true) return 'X';
  return String(v).replace(/\s+/g, ' ').trim();
}

function asBool(v: PdaValue): boolean {
  if (typeof v === 'boolean') return v;
  const s = asText(v).toLowerCase();
  return s !== '' && s !== '0' && s !== 'no' && s !== 'false';
}

/** Rimuove i caratteri non rappresentabili in WinAnsi (font standard). */
export function sanitizeForFont(text: string, font: PDFFont): string {
  let out = '';
  for (const ch of text) {
    try {
      font.encodeText(ch);
      out += ch;
    } catch {
      const plain = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      try {
        font.encodeText(plain);
        out += plain;
      } catch {
        out += '?';
      }
    }
  }
  return out;
}

/** Seleziona uno stato "on" sui widget di un campo pulsante, scegliendo l'opzione richiesta. */
function setButtonState(field: PDFCheckBox | PDFRadioGroup, option: string | undefined, on: boolean): boolean {
  const acro = field.acroField;
  const widgets = acro.getWidgets();
  let chosen: PDFName | undefined;
  for (const w of widgets) {
    const ap = w.dict.lookup(PDFName.of('AP'));
    const n = ap instanceof PDFDict ? ap.lookup(PDFName.of('N')) : undefined;
    const keys = n instanceof PDFDict ? n.keys() : [];
    const onKeys = keys.filter((k) => k.decodeText() !== 'Off');
    const match = option
      ? onKeys.find((k) => k.decodeText().toLowerCase() === option.toLowerCase())
      : onKeys[0];
    if (on && match) {
      w.dict.set(PDFName.of('AS'), match);
      chosen = chosen || match;
    } else {
      w.dict.set(PDFName.of('AS'), PDFName.of('Off'));
    }
  }
  acro.dict.set(PDFName.of('V'), on && chosen ? chosen : PDFName.of('Off'));
  return Boolean(on && chosen);
}

/**
 * Converte coordinate "visive" (come appaiono a schermo, origine in basso a sinistra del riquadro visibile)
 * nello spazio utente della pagina, tenendo conto dell'origine del MediaBox e della rotazione /Rotate.
 */
function visualToUser(page: PDFPage, vx: number, vy: number): { x: number; y: number; rotate: number } {
  const box = page.getMediaBox();
  const rot = ((page.getRotation().angle % 360) + 360) % 360;
  if (rot === 90) return { x: box.x + box.width - vy, y: box.y + vx, rotate: 90 };
  if (rot === 180) return { x: box.x + box.width - vx, y: box.y + box.height - vy, rotate: 180 };
  if (rot === 270) return { x: box.x + vy, y: box.y + box.height - vx, rotate: 270 };
  return { x: box.x + vx, y: box.y + vy, rotate: 0 };
}

function drawVisualText(page: PDFPage, text: string, vx: number, vy: number, size: number, font: PDFFont, vertical = false): void {
  const p = visualToUser(page, vx, vy);
  page.drawText(text, { x: p.x, y: p.y, size, font, color: rgb(0.05, 0.1, 0.45), rotate: degrees(p.rotate + (vertical ? 90 : 0)) });
}

/** Dimensione del testo di un campo. Alcuni PDF hanno l'aspetto (/DA) solo sui riquadri delle copie: senza quello del campo pdf-lib si ferma, e quello dei riquadri ha la precedenza. */
function setFieldFontSize(field: PDFTextField, size: number): void {
  const acro = field.acroField;
  if (!acro.getDefaultAppearance()) acro.setDefaultAppearance('/Helv 0 Tf 0 g');
  field.setFontSize(size);
  for (const w of acro.getWidgets()) {
    const da = w.getDefaultAppearance();
    if (da) w.setDefaultAppearance(da.replace(/\S+(\s+Tf)/, `${size}$1`));
  }
}

function tooLongWarning(cited: string, result: PdaFillResult): void {
  const warning = `Testo troppo lungo per lo spazio sul modulo, stampato molto piccolo: "${cited}". Abbreviarlo o controllare la pagina`;
  if (!result.warnings.includes(warning)) result.warnings.push(warning);
}

function fitSize(font: PDFFont, text: string, size: number, maxWidth?: number): number {
  if (!maxWidth) return size;
  let s = size;
  while (s > 5 && font.widthOfTextAtSize(text, s) > maxWidth) s -= 0.25;
  return s;
}

export async function fillPdaTemplate(
  template: PdaTemplate,
  templateBytes: Uint8Array,
  data: PdaData,
  opts: { flatten?: boolean; editableOverlay?: boolean } = {}
): Promise<PdaFillResult> {
  const pdf = await PDFDocument.load(templateBytes, { updateMetadata: false });
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const pages = pdf.getPages();
  const result: PdaFillResult = { bytes: new Uint8Array(), filled: 0, skippedEmpty: 0, missingFields: [], warnings: [] };
  const hasForm = template.mode === 'acroform';
  const form = opts.editableOverlay ? pdf.getForm() : (hasForm ? pdf.getForm() : undefined);
  let overlayIdx = 0;

  const overlayPages = (page: number): number[] => {
    return [page, ...(template.pageCopies?.[page] || [])];
  };

  for (const name of template.clearFields || []) {
    const field = form?.getFieldMaybe(name);
    if (field instanceof PDFCheckBox || field instanceof PDFRadioGroup) setButtonState(field, undefined, false);
    else if (field instanceof PDFDropdown) field.clear();
    else if (field instanceof PDFTextField) field.setText('');
    else result.missingFields.push(name);
  }

  for (const spec of template.fields as PdaFieldSpec[]) {
    if (spec.kind === 'acroText' || spec.kind === 'acroCheck') {
      if (!form) continue;
      const field = form.getFieldMaybe(spec.name);
      if (!field) {
        result.missingFields.push(spec.name);
        continue;
      }
      if (spec.kind === 'acroText') {
        const text = sanitizeForFont(asText(resolvePdaSource(spec.value, data)), font);
        if (!text) { result.skippedEmpty++; continue; }
        if (field instanceof PDFDropdown) {
          if (field.getOptions().includes(text)) { field.select(text); result.filled++; }
          else result.warnings.push(`"${spec.name}": opzione "${text}" non trovata`);
          continue;
        }
        if (!(field instanceof PDFTextField)) {
          result.warnings.push(`Il campo "${spec.name}" non è un campo di testo`);
          continue;
        }
        if (field.isCombed()) {
          const max = field.getMaxLength() ?? spec.combCells;
          if (max) {
            if (field.getMaxLength() === undefined) field.setMaxLength(max);
          } else {
            field.disableCombing();
          }
        }
        const widgetH = field.acroField.getWidgets()[0]?.getRectangle().height ?? 12;
        if (field.isMultiline() && widgetH < 20) field.disableMultiline();
        const max = field.getMaxLength();
        let value = text;
        if (max !== undefined && value.length > max) {
          result.warnings.push(`"${spec.name}": testo troncato a ${max} caratteri`);
          value = value.slice(0, max);
        }
        field.setText(value);
        if (spec.fit) {
          const width = field.acroField.getWidgets()[0]?.getRectangle().width;
          const size = fitSize(font, value, spec.fontSize ?? 9, width && width - 6);
          setFieldFontSize(field, size);
          // Nemmeno al minimo ci sta: sul modulo la fine non si vede
          if (width && font.widthOfTextAtSize(value, size) > width - 6) tooLongWarning(value, result);
        } else if (spec.fontSize) setFieldFontSize(field, spec.fontSize);
        result.filled++;
      } else {
        const on = asBool(resolvePdaSource(spec.when, data));
        if (!(field instanceof PDFCheckBox) && !(field instanceof PDFRadioGroup)) {
          // Alcune PDA usano campi di testo come caselle: si scrive "X"
          if (field instanceof PDFTextField) {
            if (on) { field.setText('X'); result.filled++; } else result.skippedEmpty++;
          }
          continue;
        }
        if (!on) { result.skippedEmpty++; continue; }
        if (setButtonState(field, spec.option, true)) result.filled++;
        else result.warnings.push(`"${spec.name}": opzione "${spec.option ?? 'on'}" non trovata`);
      }
      continue;
    }

    // Sovrimpressione
    for (const pageNo of overlayPages(spec.page)) {
      const page = pages[pageNo - 1];
      if (!page) { result.warnings.push(`Pagina ${pageNo} inesistente`); continue; }
      for (const dx of [0, ...(template.pageOffsetsX?.[pageNo] || [])]) {
        if (spec.kind === 'mark') {
          const on = asBool(resolvePdaSource(spec.when, data));
          if (opts.editableOverlay && form) {
            const size = spec.size ?? 9;
            const p = visualToUser(page, spec.x + dx, spec.y);
            const boxSize = Math.max(9, size + 2);
            const chk = form.createCheckBox(`__ovchk_${overlayIdx++}`);
            if (on) chk.check();
            chk.addToPage(page, {
              x: p.x - 1,
              y: p.y - 1.5,
              width: boxSize,
              height: boxSize,
              borderWidth: 0
            });
            if (on) result.filled++;
            else result.skippedEmpty++;
            continue;
          }
          if (!on) { result.skippedEmpty++; continue; }
          const size = spec.size ?? 9;
          drawVisualText(page, 'X', spec.x + dx, spec.y, size, font);
          result.filled++;
          continue;
        }
        const raw = sanitizeForFont(asText(resolvePdaSource(spec.value, data)), font);
        if (!raw) {
          if (opts.editableOverlay && form && !spec.vertical && typeof spec.value === 'string' && !spec.cellPitch) {
            const size = spec.size ?? 8.5;
            const p = visualToUser(page, spec.x + dx, spec.y);
            const tf = form.createTextField(`__ov_${overlayIdx++}`);
            tf.setText('');
            tf.addToPage(page, {
              x: p.x,
              y: p.y - 2.5,
              width: Math.max(24, spec.maxWidth ?? 90),
              height: Math.max(11, size + 4),
              borderWidth: 0
            });
            tf.setFontSize(size);
          }
          result.skippedEmpty++;
          continue;
        }
        const size = spec.size ?? 8.5;
        if (opts.editableOverlay && form && !spec.vertical) {
          const width = spec.cellPitch && spec.combCells
            ? spec.cellPitch * spec.combCells
            : spec.cellPitch
              ? spec.cellPitch * Math.max(raw.length, 6)
              : Math.max(24, spec.maxWidth ?? Math.max(60, font.widthOfTextAtSize(raw, size) + 12));
          const s = spec.cellPitch && raw.length <= (spec.combCells ?? Infinity)
            ? size
            : fitSize(font, raw, size, spec.cellPitch ? spec.cellPitch * (spec.combCells ?? Math.max(raw.length, 1)) : spec.maxWidth);
          if (spec.minSize && s < spec.minSize) {
            tooLongWarning(spec.warnText ? asText(resolvePdaSource(spec.warnText, data)) : raw, result);
          }
          const p = visualToUser(page, spec.x + dx, spec.y);
          const tf = form.createTextField(`__ov_${overlayIdx++}`);
          if (spec.cellPitch && raw.length <= (spec.combCells ?? Infinity)) {
            tf.setMaxLength(Math.max(raw.length, spec.combCells ?? raw.length));
            tf.enableCombing();
          }
          tf.setText(raw);
          tf.addToPage(page, {
            x: p.x,
            y: p.y - 2.5,
            width,
            height: Math.max(11, size + 4),
            borderWidth: 0
          });
          setFieldFontSize(tf, s);
          result.filled++;
          continue;
        }
        if (spec.cellPitch && raw.length <= (spec.combCells ?? Infinity)) {
          Array.from(raw).forEach((ch, i) => {
            const w = font.widthOfTextAtSize(ch, size);
            drawVisualText(page, ch, spec.x + dx + i * spec.cellPitch! + (spec.cellPitch! - w) / 2, spec.y, size, font);
          });
        } else {
          // Più lettere che caselle: tutto il testo, rimpicciolito, nello spazio del pettine
          const s = fitSize(font, raw, size, spec.cellPitch ? spec.cellPitch * spec.combCells! : spec.maxWidth);
          if (spec.minSize && s < spec.minSize) {
            tooLongWarning(spec.warnText ? asText(resolvePdaSource(spec.warnText, data)) : raw, result);
          }
          drawVisualText(page, raw, spec.x + dx, spec.y, s, font, spec.vertical);
        }
        result.filled++;
      }
    }
  }

  if (form) {
    try { form.updateFieldAppearances(font); } catch { /* alcune PDA esterne hanno campi con font parziali */ }
    if (opts.flatten) form.flatten();
  }
  result.bytes = await pdf.save({ updateFieldAppearances: false });
  return result;
}
