import { RotateCcw } from 'lucide-react';
import { saveLanguage, usePreferenceKeys } from '../../context/PreferencesContext';
import { LanguageSelect } from '../../components/layout/LanguageSelect';
import { LookControls } from '../../components/layout/LookControls';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { Checkbox, Button, CardHeader, Field, Select, cardClass, useToast } from '../../components/ui';
import { PAGE_SIZES, useUiPrefs } from '../../lib/ui-prefs';
import { usePortal } from '../../context/PortalContext';
import { tr } from '../../i18n';

/** Pagine che si possono aprire all'accesso. */
const START_PAGES = [
  { value: '/', label: tr('Oggi') },
  { value: '/clienti', label: tr('Clienti') },
  { value: '/affiliazioni', label: tr('Affiliazioni') },
  { value: '/da-sanare', label: tr('Da sanare') },
  { value: '/pratiche/portale', label: tr('Pratiche → Stato sul portale') },
  { value: '/pratiche/scadenze', label: tr('Pratiche → Scadenzario') },
  { value: '/pratiche/contratti', label: tr('Pratiche → Contratti') },
  { value: '/pratiche/riepilogo', label: tr('Pratiche → Riepilogo') },
  { value: '/provvigioni/importi', label: tr('Provvigioni') },
  { value: '/offerte/modulistica', label: tr('Vendita → Offerte e CTE') }
];

/**
 * Preferenze dell'utente: aspetto (tema, colore, testo, densità, larghezza), elenchi e filtri, lingua.
 * Valgono solo per chi le sceglie e si salvano subito.
 */
export function PreferencesPage() {
  const p = useUiPrefs();
  const { hasPortals } = usePortal();
  const toast = useToast();
  const confirm = useConfirm();
  const { keys, removeWhere } = usePreferenceKeys();
  const filterCount = keys.filter((k) => k.startsWith('filter.')).length;
  const layoutCount = keys.filter((k) => k.startsWith('columns.') || k.startsWith('sort.')).length;

  const resetFilters = async () => {
    if (!(await confirm({ title: tr('Togliere i filtri ricordati?'), message: tr('Gli elenchi si apriranno senza filtri.'), confirmLabel: tr('Togli i filtri') }))) return;
    const n = removeWhere((k) => k.startsWith('filter.'));
    toast.success(tr('Filtri tolti: {{n}}.', { n }));
  };
  const resetLayout = async () => {
    if (!(await confirm({ title: tr('Ripristinare colonne e ordinamenti?'), message: tr('Tutte le tabelle tornano alle colonne e all\'ordine di partenza.'), confirmLabel: tr('Ripristina') }))) return;
    const n = removeWhere((k) => k.startsWith('columns.') || k.startsWith('sort.'));
    toast.success(tr('Tabelle ripristinate: {{n}}.', { n }));
  };

  return (
    <div className="space-y-4 max-w-4xl">
      <section className={cardClass}>
        <CardHeader title={tr('Aspetto')} info={tr('Valgono solo per te, su ogni PC da cui entri, e si salvano appena le scegli.')} />
        <div className="p-4 space-y-4">
          <LookControls />
          <Checkbox checked={p.navMini} onChange={(e) => p.setNavMini(e.target.checked)} className="items-start text-xs max-md:hidden">
            <span>
              <span className="font-semibold text-slate-800">{tr('Menu laterale a icone')}</span>
              <span className="block text-muted">{tr('Il menu a sinistra mostra solo le icone e lascia più spazio alle pagine.')}</span>
            </span>
          </Checkbox>
        </div>
      </section>

      <section className={cardClass}>
        <CardHeader title={tr('Elenchi e filtri')} />
        <div className="p-4 space-y-4">
          <Checkbox checked={p.scrollBoxes} onChange={(e) => p.setScrollBoxes(e.target.checked)} className="items-start text-xs">
            <span>
              <span className="font-semibold text-slate-800">{tr('Riquadri a scorrimento')}</span>
              <span className="block text-muted">{tr('Tabelle ed elenchi lunghi scorrono dentro il loro riquadro, con l\'intestazione sempre in vista, invece di allungare la pagina.')}</span>
            </span>
          </Checkbox>
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label={tr('Pagina all\'accesso')}>
              <Select value={p.startPage} onChange={(e) => p.setStartPage(e.target.value)}>
                {START_PAGES.filter((o) => hasPortals || o.value !== '/pratiche/portale').map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </Select>
            </Field>
            <Field label={tr('Righe mostrate per volta nelle tabelle')}>
              <Select value={String(p.pageSize)} onChange={(e) => p.setPageSize(Number(e.target.value))}>
                {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
              </Select>
            </Field>
          </div>
          <div className="flex flex-wrap gap-2 pt-1">
            <Button onClick={resetFilters} disabled={filterCount === 0} icon={<RotateCcw className="w-3.5 h-3.5" />}>
              {tr('Togli i filtri ricordati ({{n}})', { n: filterCount })}
            </Button>
            <Button onClick={resetLayout} disabled={layoutCount === 0} icon={<RotateCcw className="w-3.5 h-3.5" />}>
              {tr('Ripristina colonne e ordinamenti ({{n}})', { n: layoutCount })}
            </Button>
          </div>
        </div>
      </section>

      <section className={cardClass}>
        <CardHeader title={tr('Lingua')} info={tr('Cambiarla ricarica la pagina.')} />
        <div className="p-4">
          <LanguageSelect onPick={saveLanguage} className="text-slate-800" />
        </div>
      </section>
    </div>
  );
}
