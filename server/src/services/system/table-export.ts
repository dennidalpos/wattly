/** Elenchi scaricati in Excel o CSV: una colonna per voce, un oggetto per riga. Le esportazioni restano in italiano. */
import ExcelJS from 'exceljs';
import type { Response } from 'express';
import { contentDisposition } from '../../middleware/security.js';

/** `width` è la larghezza della colonna nel foglio Excel, in caratteri. */
export interface ExportColumn { key: string; label: string; width?: number }
export type ExportRow = Record<string, unknown>;
export interface ExportSheet { name: string; columns: ExportColumn[]; rows: ExportRow[] }

function send(res: Response, type: string, fileName: string, body: Buffer | string): void {
  res.setHeader('Content-Type', type);
  res.setHeader('Content-Disposition', contentDisposition('attachment', fileName));
  res.send(body);
}

/** Un testo nel foglio resta testo, anche se comincia con «=»; un oggetto ExcelJS lo leggerebbe come formula o collegamento. */
const cell = (v: unknown) => (v !== null && typeof v === 'object' && !(v instanceof Date) ? JSON.stringify(v) : v);

/** Un file Excel, con un foglio per elenco. `fileName` ha già l'estensione. */
export async function sendXlsx(res: Response, fileName: string, sheets: ExportSheet[]): Promise<void> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Wattly';
  for (const { name, columns, rows } of sheets) {
    const ws = wb.addWorksheet(name);
    ws.columns = columns.map(({ key, label, width = 20 }) => ({ header: label, key, width }));
    for (const r of rows) ws.addRow(columns.map((c) => cell(r[c.key])));
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
  }
  send(res, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', fileName, Buffer.from(await wb.xlsx.writeBuffer()));
}

/** Importi con la virgola (Excel in italiano legge "12.5" come una data); un testo che Excel eseguirebbe come formula resta testo. */
function csvCell(v: unknown): string {
  const s = typeof v === 'number' ? String(v).replace('.', ',') : String(cell(v) ?? '');
  const formula = typeof v !== 'number' && (/^[=@\t]/.test(s) || (/^[+-]/.test(s) && !/^[+-][\d\s.,/()-]*$/.test(s)));
  return `"${formula ? "'" : ''}${s.replace(/"/g, '""')}"`;
}

/** Un file CSV con il punto e virgola, come lo apre Excel in italiano. */
export function sendCsv(res: Response, fileName: string, columns: ExportColumn[], rows: ExportRow[]): void {
  const lines = [columns.map((c) => c.label), ...rows.map((r) => columns.map((c) => r[c.key]))];
  send(res, 'text/csv; charset=utf-8', fileName, '\uFEFF' + lines.map((l) => l.map(csvCell).join(';')).join('\r\n'));
}
