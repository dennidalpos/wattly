import type { DataColumn } from '../../components/ui';
import { fmtDate, fmtEuro } from '../../lib/format';
import { mandateName } from '../../components/suppliers/MandatePlansSection';
import { tr } from '../../i18n';
import type { CommissionsData } from './data';

type Supplier = CommissionsData['bySupplier'][number];

/** Importi per fornitore: in Provvigioni e nello spazio di un'affiliazione. */
export const SUPPLIER_COLUMNS: DataColumn<Supplier, 'gestore' | 'pagate' | 'daFatturare' | 'inLavorazione' | 'storni'>[] = [
  { key: 'gestore', label: tr('Fornitore'), primary: true, required: true, className: 'font-semibold', sortValue: (s) => s.gestore, render: (s) => s.gestore },
  { key: 'pagate', label: tr('Pagate'), align: 'right', className: 'tabular-nums', sortValue: (s) => s.pagate || 0, render: (s) => fmtEuro(s.pagate) },
  { key: 'daFatturare', label: tr('Da fatturare'), align: 'right', className: 'tabular-nums', sortValue: (s) => s.daFatturare || 0, render: (s) => fmtEuro(s.daFatturare) },
  { key: 'inLavorazione', label: tr('In lavorazione'), align: 'right', className: 'tabular-nums', sortValue: (s) => s.inLavorazione || 0, render: (s) => fmtEuro(s.inLavorazione) },
  { key: 'storni', label: tr('Storni'), align: 'right', className: 'tabular-nums', sortValue: (s) => s.storni || 0, render: (s) => fmtEuro(s.storni) }
];

type Reversal = CommissionsData['reversals'][number];

/** Provvigioni stornate, una per riga. */
export const REVERSAL_COLUMNS: DataColumn<Reversal, 'cliente' | 'data' | 'gestore' | 'importo'>[] = [
  { key: 'cliente', label: tr('Cliente'), primary: true, required: true, className: 'font-semibold wrap-anywhere', sortValue: (r) => r.cliente || '', render: (r) => r.cliente || '—' },
  { key: 'data', label: tr('Data storno'), className: 'whitespace-nowrap', sortValue: (r) => r.data || '', render: (r) => fmtDate(r.data) },
  { key: 'gestore', label: tr('Fornitore'), sortValue: (r) => r.gestore || '', render: (r) => r.gestore || '—' },
  { key: 'importo', label: tr('Importo'), align: 'right', className: 'tabular-nums whitespace-nowrap', sortValue: (r) => r.importo || 0, render: (r) => fmtEuro(r.importo) }
];

export type Plan = CommissionsData['plans'][number];
type PlanCol = 'gestore' | 'agency' | 'mandate' | 'profilo' | 'tipologia' | 'offerta' | 'livello' | 'importo';

const planMandate = (p: Plan) => (p.mandateId === null ? tr('Senza mandato') : mandateName(p.agency, p.mandateCode));
/** Voci dei piani scaricati dal portale. */
export const PLAN_COLUMNS: DataColumn<Plan, PlanCol>[] = [
  { key: 'gestore', label: tr('Fornitore'), className: 'font-semibold', sortValue: (p) => p.gestore, render: (p) => p.gestore },
  { key: 'agency', label: tr('Agenzia'), sortValue: (p) => p.agency, render: (p) => p.agency },
  { key: 'mandate', label: tr('Mandato'), sortValue: planMandate, render: planMandate },
  { key: 'profilo', label: tr('Profilo'), sortValue: (p) => p.profilo || '', render: (p) => p.profilo },
  { key: 'tipologia', label: tr('Tipologia'), sortValue: (p) => p.tipologia || '', render: (p) => p.tipologia },
  { key: 'offerta', label: tr('Offerta'), required: true, primary: true, className: 'font-medium', sortValue: (p) => p.offerta || '', render: (p) => p.offerta },
  { key: 'livello', label: tr('Livello'), className: 'text-muted', sortValue: (p) => p.livello || '', render: (p) => p.livello },
  { key: 'importo', label: tr('Importo'), align: 'right', className: 'font-semibold', sortValue: (p) => p.importo ?? -1, render: (p) => (p.importo != null ? fmtEuro(p.importo) : p.importoText) }
];
