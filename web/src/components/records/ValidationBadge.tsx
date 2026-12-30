import { AlertTriangle, CheckCircle2, XCircle } from 'lucide-react';
import { tr } from '../../i18n';

export function fieldToneClass(
  value: string | null | undefined,
  isValid: boolean,
  opts?: { required?: boolean; forceInvalid?: boolean }
): string {
  const hasVal = String(value ?? '').trim().length > 0;
  if (opts?.forceInvalid) return 'border-rose-500 bg-rose-50/50 focus:border-rose-600';
  if (!hasVal) {
    return opts?.required ? 'border-rose-500 bg-rose-50/50 focus:border-rose-600' : 'border-field';
  }
  return isValid
    ? 'border-emerald-400/90 focus:border-emerald-600'
    : 'border-rose-500 bg-rose-50/50 focus:border-rose-600';
}

export function ValidationBadge({
  value,
  isValid,
  required = false,
  forceInvalid = false,
  validText = tr('Valido'),
  invalidText = tr('Non valido'),
  missingText = tr('Obbligatorio')
}: {
  value: string | null | undefined;
  isValid: boolean;
  required?: boolean;
  forceInvalid?: boolean;
  validText?: string;
  invalidText?: string;
  missingText?: string;
}) {
  const hasVal = String(value ?? '').trim().length > 0;
  if (!hasVal && !required && !forceInvalid) return null;

  if (!hasVal && (required || forceInvalid)) {
    return (
      <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-rose-700 ml-1.5" title={missingText}>
        <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> {missingText}
      </span>
    );
  }

  return isValid && !forceInvalid ? (
    <span className="inline-flex items-center align-middle ml-1 text-emerald-700" title={validText}>
      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /><span className="sr-only">{validText}</span>
    </span>
  ) : (
    <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-rose-700 ml-1.5" title={invalidText}>
      <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> {invalidText}
    </span>
  );
}

export function AttachmentValidationBadge({
  present,
  required,
  missingText = tr('Allegato obbligatorio mancante'),
  presentText = tr('Allegato presente')
}: {
  present: boolean;
  required: boolean;
  missingText?: string;
  presentText?: string;
}) {
  if (!required && !present) return null;
  if (present) {
    return (
      <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-emerald-700" title={presentText}>
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> {presentText}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-rose-700" title={missingText}>
      <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> {missingText}
    </span>
  );
}

export function ValidationSummaryBanner({
  errors,
  okText = tr('Tutti i controlli di validazione superati')
}: {
  errors: Array<{ label: string; detail?: string }>;
  okText?: string;
}) {
  if (errors.length === 0) {
    return (
      <div className="flex items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50/70 px-3 py-1.5 text-xs font-medium text-emerald-800" role="status">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{okText}</span>
      </div>
    );
  }
  return (
    <details className="rounded-md border border-rose-300 bg-rose-50/80 text-xs text-rose-900" role="alert">
      <summary className="cursor-pointer flex items-center gap-1.5 px-3 py-2 font-semibold">
        <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0" aria-hidden="true" />
        <span>
          {errors.length === 1
            ? tr('1 campo o allegato non supera la validazione')
            : tr('{{n}} campi o allegati non superano la validazione', { n: errors.length })}
        </span>
      </summary>
      <ul className="border-t border-rose-200 bg-white/90 px-4 py-2 space-y-1 rounded-b-md">
        {errors.map((err, i) => (
          <li key={`${err.label}-${i}`} className="flex items-start gap-1.5 text-rose-800">
            <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-rose-600" aria-hidden="true" />
            <span>
              <b>{err.label}</b>
              {err.detail ? <span className="text-slate-600"> — {err.detail}</span> : null}
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}
