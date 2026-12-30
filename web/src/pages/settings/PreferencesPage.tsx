import { RotateCcw } from 'lucide-react';
import { saveLanguage, usePreference, usePreferenceKeys } from '../../context/PreferencesContext';
import { DISMISSED_WARNINGS_KEY } from '../../components/records/AgentWarningsBanner';
import { LanguageSelect } from '../../components/layout/LanguageSelect';
import { LookControls } from '../../components/layout/LookControls';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { Checkbox, Button, CardHeader, Field, Select, cardClass, useToast } from '../../components/ui';
import { IDLE_DIM_OPTIONS, PAGE_SIZES, useUiPrefs } from '../../lib/ui-prefs';
import { useSiteMap } from '../../lib/site-map';
import { tr } from '../../i18n';

/**
 * Preferenze dell'utente: aspetto (tema, colore, testo, densità, larghezza), elenchi e filtri, lingua.
 * Valgono solo per chi le sceglie e si salvano subito.
 */
export function PreferencesPage() {
  const p = useUiPrefs();
  // Pagine che si possono aprire all'accesso: quelle di lavoro, che questo utente vede
  const startPages = useSiteMap().filter((s) => s.base !== '/impostazioni')
    .flatMap((s) => s.pages.filter((t) => !t.hidden).map((t) => ({ to: t.to, label: s.pages.length > 1 ? `${s.label} → ${t.label}` : s.label })));
  const toast = useToast();
  const confirm = useConfirm();
  const { keys, removeWhere } = usePreferenceKeys();
  const [dismissedWarnings, setDismissedWarnings] = usePreference<string[]>(DISMISSED_WARNINGS_KEY, []);
  const dismissedCount = Array.isArray(dismissedWarnings) ? dismissedWarnings.length : 0;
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
    <div className="space-y-4 max-w-4xl page-measure">
      <section className={cardClass}>
        <CardHeader level={3} title={tr('Aspetto')} info={tr('Valgono solo per te, su ogni PC da cui entri, e si salvano appena le scegli.')} />
        <div className="p-4 space-y-4">
          <LookControls />
          <Field label={tr('Voci del menu laterale')} hint={tr('Collassate: si vedono solo i titoli, e si apre la sezione in cui ti trovi. Espanse: tutte le voci sempre in vista.')} className="max-w-xs">
            <Select value={p.navExpanded ? 'espanse' : 'collassate'} onChange={(e) => p.setNavExpanded(e.target.value === 'espanse')}>
              <option value="collassate">{tr('Collassate')}</option>
              <option value="espanse">{tr('Espanse')}</option>
            </Select>
          </Field>
          <Checkbox checked={p.navMini} onChange={(e) => p.setNavMini(e.target.checked)} className="items-start text-xs max-md:hidden">
            <span>
              <span className="font-semibold text-slate-800">{tr('Menu laterale a icone')}</span>
              <span className="block text-muted">{tr('Il menu a sinistra mostra solo le icone e lascia più spazio alle pagine.')}</span>
            </span>
          </Checkbox>
          <Field
            label={tr('Oscuramento vista per inattività')}
            hint={tr('Dopo questo tempo senza attività la vista si oscura, senza uscire dall\'account. Nella finestra di Wattly conta l\'uso di tutto il PC, nel browser solo quello di questa pagina.')}
            className="max-w-xs"
          >
            <Select value={String(p.idleDimMinutes)} onChange={(e) => p.setIdleDimMinutes(Number(e.target.value))}>
              {IDLE_DIM_OPTIONS.map((m) => (
                <option key={m} value={m}>
                  {m === 0 ? tr('Spento') : m === 1 ? tr('1 minuto') : tr('{{n}} minuti', { n: m })}
                </option>
              ))}
            </Select>
          </Field>
          <Checkbox checked={p.idleLock} disabled={p.idleDimMinutes === 0} onChange={(e) => p.setIdleLock(e.target.checked)} className="items-start text-xs">
            <span>
              <span className="font-semibold text-slate-800">{tr('Chiedi la password allo sblocco')}</span>
              <span className="block text-muted">{p.idleDimMinutes === 0
                ? tr('Prima scegli dopo quanto tempo oscurare la vista.')
                : tr('Quando la vista si oscura tutte le finestre aperte con questo accesso si bloccano, e per continuare serve la tua password. Ciò che stavi scrivendo resta, e i lavori già avviati continuano.')}</span>
            </span>
          </Checkbox>
        </div>
      </section>

      <section className={cardClass}>
        <CardHeader level={3} title={tr('Elenchi e filtri')} />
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
                {startPages.map((o) => <option key={o.to} value={o.to}>{o.label}</option>)}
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
            {dismissedCount > 0 && (
              <Button onClick={() => { setDismissedWarnings([]); toast.success(tr('Avvisi ripristinati.')); }} icon={<RotateCcw className="w-3.5 h-3.5" />}>
                {tr('Ripristina avvisi nascosti ({{n}})', { n: dismissedCount })}
              </Button>
            )}
          </div>
        </div>
      </section>

      <section className={cardClass}>
        <CardHeader level={3} title={tr('Lingua')} info={tr('Cambiarla ricarica la pagina.')} />
        <div className="p-4">
          <LanguageSelect onPick={saveLanguage} className="text-slate-800" />
        </div>
      </section>
    </div>
  );
}
