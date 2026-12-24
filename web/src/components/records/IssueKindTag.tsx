import { CircleAlert, Paperclip, PencilLine, SearchCheck, type LucideIcon } from 'lucide-react';
import type { IssueKind } from '@shared/issues';
import { tr } from '../../i18n';

const KINDS: Record<IssueKind, { label: string; icon: LucideIcon; cls: string }> = {
  errato: { label: tr('Campo errato'), icon: CircleAlert, cls: 'text-rose-700' },
  mancante: { label: tr('Campo mancante'), icon: PencilLine, cls: 'text-muted' },
  allegato: { label: tr('Allegato mancante'), icon: Paperclip, cls: 'text-muted' },
  verificare: { label: tr('Da verificare'), icon: SearchCheck, cls: 'text-muted' }
};

export const issueKindLabel = (kind: IssueKind): string => KINDS[kind].label;

/**
 * Che cos'è il problema: un campo da scrivere o da correggere, un file da allegare, o una situazione da controllare.
 * `repeated`: uguale alla voce sopra, resta solo per i lettori di schermo.
 */
export function IssueKindTag({ kind, repeated = false, className }: { kind: IssueKind; repeated?: boolean; className: string }) {
  const { label, icon: Icon, cls } = KINDS[kind];
  return (
    <span className={`shrink-0 self-start whitespace-nowrap text-xs ${cls} ${className}`}>
      {repeated ? <span className="sr-only">{label}</span> : <span className="inline-flex items-center gap-1.5"><Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> {label}</span>}
    </span>
  );
}
