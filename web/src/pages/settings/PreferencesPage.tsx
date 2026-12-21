import React from 'react';
import { Check, RotateCcw } from 'lucide-react';
import { saveLanguage, usePreferenceKeys } from '../../context/PreferencesContext';
import { LanguageSelect } from '../../components/LanguageSelect';
import { useConfirm } from '../../components/ConfirmDialog';
import { Button, CardHeader, Field, Select, cardClass, useToast } from '../../components/ui';
import { ACCENTS, DENSITIES, PAGE_SIZES, TEXT_SIZES, THEMES, WIDTHS, useUiPrefs } from '../../lib/ui-prefs';
import { tr } from '../../i18n';

/** Pagine che si possono aprire all'accesso. */
const START_PAGES = [
  { value: '/', label: tr('Oggi') },
  { value: '/clienti', label: tr('Clienti') },
  { value: '/pratiche/portale', label: tr('Pratiche → Stato sul portale') },
  { value: '/pratiche/scadenze', label: tr('Pratiche → Scadenzario') },
  { value: '/pratiche/contratti', label: tr('Pratiche → Contratti') },
  { value: '/pratiche/riepilogo', label: tr('Pratiche → Riepilogo') },
  { value: '/provvigioni/importi', label: tr('Provvigioni') },
  { value: '/offerte/modulistica', label: tr('Offerte e moduli → CTE e modulistica') }
];

/** Scelta a pulsanti (uno solo attivo), per opzioni brevi da vedere tutte insieme. */
function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Array<{ value: T; label: string }>; onChange: (v: T) => void }) {
  return (
    <fieldset>
      <legend className="block text-xs font-bold text-slate-600 mb-1">{label}</legend>
      <div className="flex flex-wrap gap-1.5">
        {options.map((o) => {
          const active = o.value === value;
          return (
            <button
              key={o.value}
              type="button"
              aria-pressed={active}
              onClick={() => onChange(o.value)}
              className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer transition ${active ? 'bg-brand border-brand text-white' : 'bg-white border-field text-slate-700 hover:bg-slate-100'}`}
            >
              {active && <Check className="w-3.5 h-3.5" aria-hidden="true" />}
              {o.label}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

/**
 * Preferenze dell'utente: aspetto (tema, colore, testo, densità, larghezza), elenchi e filtri, lingua.
 * Valgono solo per chi le sceglie e si salvano subito.
 */
export function PreferencesPage() {
  const p = useUiPrefs();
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
          <Choice label={tr('Tema')} value={p.theme} options={THEMES} onChange={p.setTheme} />
          <fieldset>
            <legend className="block text-xs font-bold text-slate-600 mb-1">{tr('Colore principale')}</legend>
            <div className="flex flex-wrap gap-2">
              {ACCENTS.map((a) => {
                const active = a.value === p.accent;
                return (
                  <button
                    key={a.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => p.setAccent(a.value)}
                    className={`inline-flex items-center gap-2 pl-1.5 pr-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer transition ${active ? 'border-brand ring-2 ring-brand/40 bg-white text-slate-900' : 'border-field bg-white text-slate-700 hover:bg-slate-100'}`}
                  >
                    <span className="w-5 h-5 rounded-md flex items-center justify-center" style={{ background: a.swatch }} aria-hidden="true">
                      {active && <Check className="w-3.5 h-3.5 text-white" />}
                    </span>
                    {a.label}
                  </button>
                );
              })}
            </div>
          </fieldset>
          <Choice label={tr('Dimensione del testo')} value={p.text} options={TEXT_SIZES} onChange={p.setText} />
          <Choice label={tr('Spazio tra le righe di tabelle ed elenchi')} value={p.density} options={DENSITIES} onChange={p.setDensity} />
          <Choice label={tr('Larghezza delle pagine')} value={p.width} options={WIDTHS} onChange={p.setWidth} />
        </div>
      </section>

      <section className={cardClass}>
        <CardHeader title={tr('Elenchi e filtri')} />
        <div className="p-4 space-y-4">
          <label className="flex items-start gap-2 text-xs">
            <input type="checkbox" checked={p.scrollBoxes} onChange={(e) => p.setScrollBoxes(e.target.checked)} className="mt-0.5 cursor-pointer" />
            <span>
              <span className="font-bold text-slate-800">{tr('Riquadri a scorrimento')}</span>
              <span className="block text-muted">{tr('Tabelle ed elenchi lunghi scorrono dentro il loro riquadro, con l\'intestazione sempre in vista, invece di allungare la pagina.')}</span>
            </span>
          </label>
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label={tr('Pagina all\'accesso')}>
              <Select value={p.startPage} onChange={(e) => p.setStartPage(e.target.value)}>
                {START_PAGES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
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
