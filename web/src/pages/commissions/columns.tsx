import type { DataColumn } from '../../components/ui';
import { fmtEuro } from '../../lib/format';
import { tr } from '../../i18n';
import type { CommissionsData } from './data';

type Supplier = CommissionsData['bySupplier'][number];

/** Importi per fornitore: in Provvigioni e nello spazio di un'affiliazione. */
export const SUPPLIER_COLUMNS: DataColumn<Supplier, 'gestore' | 'pagate' | 'daFatturare' | 'inLavorazione'>[] = [
  { key: 'gestore', label: tr('Fornitore'), primary: true, required: true, className: 'font-semibold', sortValue: (s) => s.gestore, render: (s) => s.gestore },
  { key: 'pagate', label: tr('Pagate'), align: 'right', className: 'tabular-nums', sortValue: (s) => s.pagate || 0, render: (s) => fmtEuro(s.pagate) },
  { key: 'daFatturare', label: tr('Da fatturare'), align: 'right', className: 'tabular-nums', sortValue: (s) => s.daFatturare || 0, render: (s) => fmtEuro(s.daFatturare) },
  { key: 'inLavorazione', label: tr('In lavorazione'), align: 'right', className: 'tabular-nums', sortValue: (s) => s.inLavorazione || 0, render: (s) => fmtEuro(s.inLavorazione) }
];

export type Plan = CommissionsData['plans'][number];
type PlanCol = 'profilo' | 'tipologia' | 'offerta' | 'livello' | 'importo';

/** Voci dei piani scaricati dal portale. */
export const PLAN_COLUMNS: DataColumn<Plan, PlanCol>[] = [
  { key: 'profilo', label: tr('Profilo'), sortValue: (p) => p.profilo || '', render: (p) => p.profilo },
  { key: 'tipologia', label: tr('Tipologia'), sortValue: (p) => p.tipologia || '', render: (p) => p.tipologia },
  { key: 'offerta', label: tr('Offerta'), required: true, primary: true, className: 'font-medium', sortValue: (p) => p.offerta || '', render: (p) => p.offerta },
  { key: 'livello', label: tr('Livello'), className: 'text-muted', sortValue: (p) => p.livello || '', render: (p) => p.livello },
  { key: 'importo', label: tr('Importo'), align: 'right', className: 'font-semibold', sortValue: (p) => p.importo ?? -1, render: (p) => (p.importo != null ? fmtEuro(p.importo) : p.importoText) }
];
