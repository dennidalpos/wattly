import { useMemo, useRef } from 'react';
import { ArrowDown, ArrowUp, Camera, ClipboardPaste, Copy, Download, Mail, Pencil, Trash2, Upload, X } from 'lucide-react';
import { tr } from '../../i18n';
import { fmtDateTime } from '../../lib/format';
import { copyText } from '../../lib/clipboard';
import { saveAs } from '../../api/client';
import { Button, Checkbox, Dialog, Field, IconButton, Input, Select, Textarea, useToast } from '../ui';
import { dataUrlToBlob } from './capture';
import type { CapturedShot, SupportKind } from './types';

function escapeHtml(s: string): string {
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

const KIND_LABELS: Record<SupportKind, string> = {
  bug: tr('Segnalazione problema'),
  support: tr('Richiesta supporto'),
  idea: tr('Suggerimento')
};

function buildEmailPlain(
  kind: SupportKind,
  subject: string,
  description: string,
  steps: string,
  shots: CapturedShot[],
  includeSpecs: boolean
): string {
  const lines: string[] = [
    `${KIND_LABELS[kind]} — Wattly v${__WATTLY_VERSION__}`,
    `Oggetto: ${subject}`,
    '',
    description.trim() || '(Nessuna descrizione inserita)',
  ];
  if (steps.trim()) {
    lines.push('', 'Passi / Cosa stavo facendo:', steps.trim());
  }
  if (shots.length > 0) {
    lines.push('', `Screenshot allegati (${shots.length}):`);
    shots.forEach((s, i) => {
      lines.push(`  ${i + 1}. ${s.caption.trim() || `Schermata ${i + 1}`}`);
      if (includeSpecs) {
        lines.push(`     Pagina: ${s.spec.pageTitle} (${s.spec.route})`);
        lines.push(`     Area ripresa: ${s.spec.crop.width}×${s.spec.crop.height} px (${s.spec.crop.widthPct}%×${s.spec.crop.heightPct}% di ${s.spec.viewport.width}×${s.spec.viewport.height}) · pos (${s.spec.crop.x}, ${s.spec.crop.y})`);
        if (s.spec.uiElements.length) lines.push(`     Elementi rilevati: ${s.spec.uiElements.join(', ')}`);
      }
    });
  }
  if (includeSpecs) {
    const ref = shots[0]?.spec;
    lines.push(
      '',
      '--- Dettagli tecnici ---',
      `Versione: Wattly v${__WATTLY_VERSION__}`,
      `Data/Ora: ${fmtDateTime(new Date().toISOString())}`,
      `Pagina corrente: ${ref ? `${ref.pageTitle} (${ref.route})` : window.location.pathname}`,
      `Viewport: ${ref ? `${ref.viewport.width}×${ref.viewport.height}` : `${window.innerWidth}×${window.innerHeight}`} px`,
      `Tema / Densità: ${ref ? `${ref.theme} / ${ref.density}` : `${document.documentElement.getAttribute('data-theme') || 'light'}`}`,
      `Browser: ${ref?.userAgent || navigator.userAgent.slice(0, 120)}`
    );
  }
  return lines.join('\n');
}

function buildEmailHtml(
  kind: SupportKind,
  subject: string,
  description: string,
  steps: string,
  shots: CapturedShot[],
  includeSpecs: boolean
): string {
  const parts: string[] = [
    '<div style="font-family:Segoe UI,Arial,sans-serif;font-size:13px;color:#0f172a;line-height:1.45;">',
    `<p style="margin:0 0 8px 0;"><strong>${escapeHtml(KIND_LABELS[kind])}</strong> · Wattly v${escapeHtml(__WATTLY_VERSION__)}</p>`,
    `<h2 style="margin:0 0 12px 0;font-size:16px;color:#0f172a;">${escapeHtml(subject)}</h2>`,
    `<p style="white-space:pre-wrap;margin:0 0 12px 0;">${escapeHtml(description.trim() || '(Nessuna descrizione inserita)')}</p>`
  ];
  if (steps.trim()) {
    parts.push(
      '<p style="margin:12px 0 4px 0;"><strong>Passi / Cosa stavo facendo:</strong></p>',
      `<p style="white-space:pre-wrap;margin:0 0 12px 0;">${escapeHtml(steps.trim())}</p>`
    );
  }
  shots.forEach((s, i) => {
    parts.push(
      '<div style="margin:16px 0;padding:10px;border:1px solid #cbd5e1;border-radius:6px;background:#f8fafc;">',
      `<div style="font-weight:600;margin-bottom:6px;">Screen #${i + 1}: ${escapeHtml(s.caption.trim() || `Schermata ${i + 1}`)}</div>`,
      `<img src="${s.annotatedDataUrl}" alt="Screen ${i + 1}" style="max-width:100%;height:auto;border:1px solid #94a3b8;border-radius:4px;display:block;" />`
    );
    if (includeSpecs) {
      parts.push(
        '<div style="margin-top:6px;font-size:11px;color:#475569;">',
        `<strong>Pagina:</strong> ${escapeHtml(s.spec.pageTitle)} (<code>${escapeHtml(s.spec.route)}</code>)<br/>`,
        `<strong>Area ripresa:</strong> ${s.spec.crop.width}×${s.spec.crop.height} px (${s.spec.crop.widthPct}%×${s.spec.crop.heightPct}% di ${s.spec.viewport.width}×${s.spec.viewport.height} px, pos ${s.spec.crop.x},${s.spec.crop.y})`
      );
      if (s.spec.uiElements.length) {
        parts.push(`<br/><strong>Elementi UI:</strong> ${escapeHtml(s.spec.uiElements.join(' · '))}`);
      }
      parts.push('</div>');
    }
    parts.push('</div>');
  });
  if (includeSpecs) {
    const ref = shots[0]?.spec;
    parts.push(
      '<hr style="border:0;border-top:1px solid #cbd5e1;margin:16px 0;"/>',
      '<table style="font-size:11px;color:#334155;border-collapse:collapse;">',
      `<tr><td style="padding:2px 8px 2px 0;"><strong>Versione</strong></td><td>Wattly v${escapeHtml(__WATTLY_VERSION__)}</td></tr>`,
      `<tr><td style="padding:2px 8px 2px 0;"><strong>Data e ora</strong></td><td>${escapeHtml(fmtDateTime(new Date().toISOString()))}</td></tr>`,
      `<tr><td style="padding:2px 8px 2px 0;"><strong>Pagina</strong></td><td>${escapeHtml(ref ? `${ref.pageTitle} (${ref.route})` : window.location.pathname)}</td></tr>`,
      `<tr><td style="padding:2px 8px 2px 0;"><strong>Viewport / Tema</strong></td><td>${ref ? `${ref.viewport.width}×${ref.viewport.height} px · ${escapeHtml(ref.theme)} · ${escapeHtml(ref.density)}` : `${window.innerWidth}×${window.innerHeight} px`}</td></tr>`,
      `<tr><td style="padding:2px 8px 2px 0;"><strong>Browser</strong></td><td>${escapeHtml(ref?.userAgent || navigator.userAgent.slice(0, 120))}</td></tr>`,
      '</table>'
    );
  }
  parts.push('</div>');
  return parts.join('');
}

/** Modale composizione bozza email multi-screen pronta per copia-incolla nel client mail dell'utente. */
export function SupportDraftModal({
  kind,
  subject,
  description,
  steps,
  includeSpecs,
  shots,
  onKindChange,
  onSubjectChange,
  onDescriptionChange,
  onStepsChange,
  onIncludeSpecsChange,
  onCaptionChange,
  onMoveShot,
  onRemoveShot,
  onEditShot,
  onStartCapture,
  onUploadFiles,
  onClearAll,
  onClose
}: {
  kind: SupportKind;
  subject: string;
  description: string;
  steps: string;
  includeSpecs: boolean;
  shots: CapturedShot[];
  onKindChange: (k: SupportKind) => void;
  onSubjectChange: (v: string) => void;
  onDescriptionChange: (v: string) => void;
  onStepsChange: (v: string) => void;
  onIncludeSpecsChange: (v: boolean) => void;
  onCaptionChange: (id: string, caption: string) => void;
  onMoveShot: (id: string, dir: -1 | 1) => void;
  onRemoveShot: (id: string) => void;
  onEditShot: (shot: CapturedShot) => void;
  onStartCapture: () => void;
  onUploadFiles: (files: FileList | null) => void;
  onClearAll: () => void;
  onClose: () => void;
}) {
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);

  const plainText = useMemo(
    () => buildEmailPlain(kind, subject, description, steps, shots, includeSpecs),
    [kind, subject, description, steps, shots, includeSpecs]
  );
  const htmlBody = useMemo(
    () => buildEmailHtml(kind, subject, description, steps, shots, includeSpecs),
    [kind, subject, description, steps, shots, includeSpecs]
  );

  const copyFullDraft = async () => {
    if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
      try {
        await navigator.clipboard.write([
          new ClipboardItem({
            'text/html': new Blob([htmlBody], { type: 'text/html' }),
            'text/plain': new Blob([plainText], { type: 'text/plain' })
          })
        ]);
        toast.success(tr('Bozza completa copiata (testo + immagini): incollala con Ctrl+V nel tuo client email.'));
        return;
      } catch { /* fallback a solo testo */ }
    }
    if (await copyText(plainText)) {
      toast.info(tr('Il browser ha copiato solo il testo e le specifiche. Usa i pulsanti Scarica per allegare le immagini.'));
    } else {
      toast.error(tr('Impossibile copiare negli appunti.'));
    }
  };

  const copyOnlyText = async () => {
    if (await copyText(plainText)) toast.success(tr('Testo e specifiche copiati negli appunti.'));
    else toast.error(tr('Impossibile copiare negli appunti.'));
  };

  const copyShotImage = async (shot: CapturedShot) => {
    if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
      try {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': dataUrlToBlob(shot.annotatedDataUrl) })]);
        toast.success(tr('Screenshot copiato negli appunti.'));
        return;
      } catch { /* non permesso */ }
    }
    toast.error(tr('Impossibile copiare l\'immagine: usa Scarica PNG.'));
  };

  const downloadShot = (shot: CapturedShot, idx: number) => {
    const url = URL.createObjectURL(dataUrlToBlob(shot.annotatedDataUrl));
    saveAs(url, `wattly-screen-${idx + 1}.png`);
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  const downloadAll = () => {
    if (!shots.length) {
      const url = URL.createObjectURL(new Blob([plainText], { type: 'text/plain;charset=utf-8' }));
      saveAs(url, 'wattly-segnalazione.txt');
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      return;
    }
    if (shots.length === 1) {
      downloadShot(shots[0], 0);
      return;
    }
    // Con più screen scarica i PNG singoli + una pagina HTML apribile/stampabile con tutto incorporato
    shots.forEach((s, i) => setTimeout(() => downloadShot(s, i), i * 180));
    const docHtml = `<!doctype html><html lang="it"><head><meta charset="utf-8"><title>${escapeHtml(subject)}</title></head><body style="max-width:900px;margin:24px auto;padding:0 16px;">${htmlBody}</body></html>`;
    const url = URL.createObjectURL(new Blob([docHtml], { type: 'text/html;charset=utf-8' }));
    setTimeout(() => {
      saveAs(url, 'wattly-bozza-segnalazione.html');
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    }, shots.length * 180 + 100);
  };

  const openMailClient = () => {
    const url = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(plainText)}`;
    window.open(url, '_blank', 'noreferrer');
    toast.info(tr('Client mail aperto: usa «Copia bozza completa» e incolla con Ctrl+V per includere gli screenshot.'));
  };

  return (
    <Dialog
      onClose={onClose}
      aria-label={tr('Segnalazione e bozza email di supporto')}
      className="m-auto w-[min(1180px,calc(100vw-1rem))] max-h-[calc(100dvh-1rem)] p-0 rounded-lg border border-line bg-white text-slate-900 shadow-2xl overflow-hidden backdrop:bg-black/65"
    >
      <div data-support-overlay className="flex flex-col max-h-[calc(100dvh-1rem)]">
        <div className="px-4 py-2.5 border-b border-line bg-head flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Camera className="w-4 h-4 text-brand shrink-0" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-slate-900 truncate">{tr('Segnalazione problema / Supporto')}</h2>
            <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[11px] font-semibold text-brand-strong tabular-nums">
              {shots.length === 1 ? tr('1 screen') : tr('{{n}} screen', { n: shots.length })}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            {shots.length > 0 && (
              <Button size="xs" variant="dangerOutline" onClick={onClearAll}>{tr('Svuota bozza')}</Button>
            )}
            <IconButton label={tr('Chiudi')} onClick={onClose}><X className="w-4 h-4" /></IconButton>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Colonna sinistra: dati segnalazione e galleria multi-screen */}
          <div className="space-y-3 min-w-0 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <Field label={tr('Tipo')}>
                <Select value={kind} onChange={(e) => onKindChange(e.target.value as SupportKind)}>
                  <option value="bug">{KIND_LABELS.bug}</option>
                  <option value="support">{KIND_LABELS.support}</option>
                  <option value="idea">{KIND_LABELS.idea}</option>
                </Select>
              </Field>
              <Field label={tr('Oggetto email')} className="sm:col-span-2">
                <Input value={subject} onChange={(e) => onSubjectChange(e.target.value)} />
              </Field>
            </div>

            <Field label={tr('Descrizione')}>
              <Textarea
                rows={3}
                value={description}
                onChange={(e) => onDescriptionChange(e.target.value)}
                placeholder={tr('Spiega il problema riscontrato o cosa ti serve…')}
              />
            </Field>

            <Field label={tr('Passi per riprodurre (opzionale)')}>
              <Textarea
                rows={2}
                value={steps}
                onChange={(e) => onStepsChange(e.target.value)}
                placeholder={tr('Es. 1) Ho aperto Clienti… 2) Ho cliccato su…')}
              />
            </Field>

            <Checkbox checked={includeSpecs} onChange={(e) => onIncludeSpecsChange(e.target.checked)} className="text-slate-700 font-medium">
              {tr('Includi dettagli tecnici e specifiche dell\'area ripresa')}
            </Checkbox>

            <div className="pt-2 border-t border-line space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-slate-800">{tr('Screenshot acquisiti ({{n}})', { n: shots.length })}</span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button size="xs" variant="primary" onClick={onStartCapture} icon={<Camera className="w-3.5 h-3.5" aria-hidden="true" />}>
                    {shots.length ? tr('+ Nuovo screen') : tr('Cattura schermo')}
                  </Button>
                  <Button size="xs" onClick={() => fileRef.current?.click()} icon={<Upload className="w-3.5 h-3.5" aria-hidden="true" />}>
                    {tr('Carica immagine')}
                  </Button>
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/*"
                    multiple
                    className="sr-only"
                    onChange={(e) => { onUploadFiles(e.target.files); e.target.value = ''; }}
                  />
                </div>
              </div>
              <p className="text-[11px] text-muted flex items-center gap-1">
                <ClipboardPaste className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                {tr('Suggerimento: puoi anche premere Ctrl+V qui per aggiungere un\'immagine dagli appunti (es. Win+Shift+S).')}
              </p>

              {shots.length === 0 ? (
                <div className="rounded-md border border-dashed border-field bg-slate-50 p-6 text-center text-muted">
                  {tr('Nessuno screenshot ancora. Clicca «Cattura schermo», incolla con Ctrl+V oppure carica un\'immagine.')}
                </div>
              ) : (
                <ul className="space-y-2.5">
                  {shots.map((shot, idx) => (
                    <li key={shot.id} className="rounded-md border border-line bg-slate-50 p-2.5 flex gap-2.5">
                      <button
                        type="button"
                        onClick={() => onEditShot(shot)}
                        title={tr('Clicca per modificare frecce e annotazioni')}
                        className="shrink-0 w-28 h-20 rounded border border-field bg-white overflow-hidden cursor-pointer hover:ring-2 hover:ring-brand"
                      >
                        <img src={shot.annotatedDataUrl} alt={`Screen ${idx + 1}`} className="w-full h-full object-contain" />
                      </button>
                      <div className="flex-1 min-w-0 space-y-1.5">
                        <div className="flex items-center gap-1.5">
                          <span className="font-semibold text-slate-900 shrink-0">#{idx + 1}</span>
                          <Input
                            value={shot.caption}
                            onChange={(e) => onCaptionChange(shot.id, e.target.value)}
                            placeholder={tr('Didascalia / nota per questa schermata…')}
                            className="py-1 bg-white"
                          />
                        </div>
                        <div className="text-[11px] text-muted truncate">
                          {shot.spec.crop.width}×{shot.spec.crop.height} px · {shot.spec.pageTitle}
                          {shot.spec.uiElements.length ? ` · ${shot.spec.uiElements[0]}` : ''}
                        </div>
                        <div className="flex flex-wrap items-center gap-1">
                          <Button size="xs" onClick={() => onEditShot(shot)} icon={<Pencil className="w-3 h-3" aria-hidden="true" />}>{tr('Annota')}</Button>
                          <Button size="xs" onClick={() => void copyShotImage(shot)} icon={<Copy className="w-3 h-3" aria-hidden="true" />}>{tr('Copia PNG')}</Button>
                          <Button size="xs" onClick={() => downloadShot(shot, idx)} icon={<Download className="w-3 h-3" aria-hidden="true" />}>{tr('PNG')}</Button>
                          <IconButton label={tr('Sposta su')} disabled={idx === 0} onClick={() => onMoveShot(shot.id, -1)}><ArrowUp className="w-3.5 h-3.5" /></IconButton>
                          <IconButton label={tr('Sposta giù')} disabled={idx === shots.length - 1} onClick={() => onMoveShot(shot.id, 1)}><ArrowDown className="w-3.5 h-3.5" /></IconButton>
                          <IconButton danger label={tr('Rimuovi screenshot')} onClick={() => onRemoveShot(shot.id)} className="ml-auto"><Trash2 className="w-3.5 h-3.5" /></IconButton>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {/* Colonna destra: anteprima bozza email WYSIWYG */}
          <div className="flex flex-col min-w-0 rounded-md border border-line bg-slate-50 overflow-hidden">
            <div className="px-3 py-2 border-b border-line bg-head text-xs font-semibold text-slate-700 flex items-center justify-between gap-2">
              <span>{tr('Anteprima bozza email')}</span>
              <span className="font-normal text-muted">{tr('Pronta per Ctrl+V nel client mail')}</span>
            </div>
            <div data-email-preview className="flex-1 min-h-64 overflow-y-auto p-4 bg-white text-slate-900 space-y-3 text-xs">
              <div className="pb-2 border-b border-line space-y-0.5">
                <div><span className="text-muted font-medium">{tr('Oggetto:')}</span> <strong>{subject}</strong></div>
                <div className="text-muted">{KIND_LABELS[kind]} · Wattly v{__WATTLY_VERSION__}</div>
              </div>
              <p className="whitespace-pre-wrap text-slate-800">{description.trim() || tr('(Nessuna descrizione inserita)')}</p>
              {steps.trim() && (
                <div>
                  <div className="font-semibold text-slate-800 mb-0.5">{tr('Passi / Cosa stavo facendo:')}</div>
                  <p className="whitespace-pre-wrap text-slate-700">{steps.trim()}</p>
                </div>
              )}
              {shots.map((s, i) => (
                <div key={s.id} className="rounded border border-line bg-slate-50 p-2.5 space-y-1.5">
                  <div className="font-semibold text-slate-900">Screen #{i + 1}: {s.caption.trim() || tr('Schermata {{n}}', { n: i + 1 })}</div>
                  <img src={s.annotatedDataUrl} alt={`Screen ${i + 1}`} className="max-w-full rounded border border-field bg-white block" />
                  {includeSpecs && (
                    <div className="text-[11px] text-slate-600 space-y-0.5">
                      <div><strong>{tr('Pagina:')}</strong> {s.spec.pageTitle} (<code>{s.spec.route}</code>)</div>
                      <div><strong>{tr('Area ripresa:')}</strong> {s.spec.crop.width}×{s.spec.crop.height} px ({s.spec.crop.widthPct}%×{s.spec.crop.heightPct}% · pos {s.spec.crop.x},{s.spec.crop.y})</div>
                      {s.spec.uiElements.length > 0 && <div><strong>{tr('Elementi UI:')}</strong> {s.spec.uiElements.join(' · ')}</div>}
                    </div>
                  )}
                </div>
              ))}
              {includeSpecs && (
                <div className="pt-2 border-t border-line text-[11px] text-slate-600 space-y-0.5">
                  <div><strong>Wattly:</strong> v{__WATTLY_VERSION__} · <strong>{tr('Viewport:')}</strong> {shots[0]?.spec.viewport.width ?? window.innerWidth}×{shots[0]?.spec.viewport.height ?? window.innerHeight} px</div>
                  <div><strong>{tr('Tema / Densità:')}</strong> {shots[0]?.spec.theme ?? (document.documentElement.getAttribute('data-theme') || 'light')} / {shots[0]?.spec.density ?? (document.documentElement.getAttribute('data-density') || 'normal')}</div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Footer azioni */}
        <div className="px-4 py-3 border-t border-line bg-head flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" onClick={() => void copyFullDraft()} icon={<Copy className="w-4 h-4" aria-hidden="true" />}>
              {tr('Copia bozza completa')}
            </Button>
            <Button onClick={() => void copyOnlyText()} icon={<Copy className="w-4 h-4" aria-hidden="true" />}>
              {tr('Copia solo testo')}
            </Button>
            <Button onClick={downloadAll} icon={<Download className="w-4 h-4" aria-hidden="true" />}>
              {shots.length > 1 ? tr('Scarica tutto') : shots.length ? tr('Scarica PNG') : tr('Scarica testo')}
            </Button>
            <Button onClick={openMailClient} icon={<Mail className="w-4 h-4" aria-hidden="true" />}>
              {tr('Apri client mail')}
            </Button>
          </div>
          <Button onClick={onClose}>{tr('Chiudi')}</Button>
        </div>
      </div>
    </Dialog>
  );
}
