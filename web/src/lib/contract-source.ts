import type { FilterDef } from '../components/ui';
import { tr } from '../i18n';

interface Sourced { fromPortal?: boolean | number; portalName?: string | null }

/** Chi ha portato una pratica: Wattly o il suo portale, senza nome se non è in funzione. */
export const sourceName = (fromPortal: boolean | number | undefined, portal: string | null | undefined): string =>
  !fromPortal ? tr('Inserite in Wattly') : portal ? tr('Dal portale {{name}}', { name: portal }) : tr('Da un portale non attivo');

const keyOf = (c: Sourced) => (c.fromPortal ? `p:${c.portalName ?? ''}` : 'wattly');
export const hasSource = (c: Sourced, value: string) => !value || keyOf(c) === value;

/** Filtro «Origine» di un elenco di pratiche: c'è solo con un portale in funzione. */
export function sourceFilter(rows: Sourced[], value: string, onChange: (v: string) => void, hasPortals: boolean): FilterDef[] {
  if (!hasPortals) return [];
  const portals = new Map(rows.filter((c) => c.fromPortal).map((c) => [keyOf(c), sourceName(c.fromPortal, c.portalName)]));
  return [{ key: 'source', label: tr('Origine'), value, onChange, allLabel: tr('Tutte le origini'), options: [{ value: 'wattly', label: tr('Inserite in Wattly') }, ...[...portals].map(([k, label]) => ({ value: k, label }))] }];
}
