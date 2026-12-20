import React from 'react';
import { CheckCircle2, XCircle } from 'lucide-react';
import { tr } from '../i18n';

export function fieldToneClass(value: string | null | undefined, isValid: boolean): string {
  const hasVal = String(value || '').trim().length > 0;
  if (!hasVal) return 'border-slate-300';
  return isValid
    ? 'border-emerald-500 bg-emerald-50/30 focus:border-emerald-600'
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
    <span className="inline-flex items-center gap-0.5 text-xs font-bold text-emerald-700 ml-1.5">
      <CheckCircle2 className="w-3 h-3" /> {validText}
    </span>
  ) : (
    <span className="inline-flex items-center gap-0.5 text-xs font-bold text-rose-700 ml-1.5">
      <XCircle className="w-3 h-3" /> {invalidText}
    </span>
  );
}
