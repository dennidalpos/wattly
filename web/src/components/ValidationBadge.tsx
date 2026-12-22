import React from 'react';
import { Check, XCircle } from 'lucide-react';
import { tr } from '../i18n';

export function fieldToneClass(value: string | null | undefined, isValid: boolean): string {
  const hasVal = String(value || '').trim().length > 0;
  if (!hasVal) return 'border-field';
  return isValid
    ? 'border-field'
    : 'border-rose-500 bg-rose-50/40 focus:border-rose-600';
}

export function ValidationBadge({
  value,
  isValid,
  validText = tr('Valido'),
  invalidText = tr('Non valido')
}: {
  value: string | null | undefined;
  isValid: boolean;
  validText?: string;
  invalidText?: string;
}) {
  const hasVal = String(value || '').trim().length > 0;
  if (!hasVal) return null;

  return isValid ? (
    <span className="inline-flex align-middle ml-1 text-emerald-700" title={validText}>
      <Check className="w-3.5 h-3.5" aria-hidden="true" /><span className="sr-only">{validText}</span>
    </span>
  ) : (
    <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-rose-700 ml-1.5">
      <XCircle className="w-3 h-3" /> {invalidText}
    </span>
  );
}
