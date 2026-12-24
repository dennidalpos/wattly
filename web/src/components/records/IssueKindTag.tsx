import { CircleAlert, Paperclip, PencilLine, SearchCheck, type LucideIcon } from 'lucide-react';
import type { IssueKind } from '@shared/issues';
import { tr } from '../../i18n';

const KINDS: Record<IssueKind, { label: string; icon: LucideIcon; cls: string }> = {
  errato: { label: tr('Campo errato'), icon: CircleAlert, cls: 'bg-rose-100 text-rose-800' },
  mancante: { label: tr('Campo mancante'), icon: PencilLine, cls: 'bg-slate-100 text-slate-700' },
  allegato: { label: tr('Allegato mancante'), icon: Paperclip, cls: 'bg-sky-100 text-brand' },
  verificare: { label: tr('Da verificare'), icon: SearchCheck, cls: 'bg-slate-100 text-slate-700' }
};

export const issueKindLabel = (kind: IssueKind): string => KINDS[kind].label;

/** Che cos'è il problema: un campo da scrivere o da correggere, un file da allegare, o una situazione da controllare. */
export function IssueKindTag({ kind, className }: { kind: IssueKind; className: string }) {
  const { label, icon: Icon, cls } = KINDS[kind];
  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 self-start whitespace-nowrap rounded px-1.5 py-0.5 text-xs font-medium ${cls} ${className}`}>
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> {label}
    </span>
  );
}
