import { Check } from 'lucide-react';
import { ACCENTS, DENSITIES, TEXT_SIZES, THEMES, WIDTHS, useUiPrefs } from '../lib/ui-prefs';
import { tr } from '../i18n';

const LEGEND = 'block text-xs font-semibold text-slate-600 mb-1';

/** Scelta a pulsanti (uno solo attivo), per opzioni brevi da vedere tutte insieme. */
function Choice<T extends string>({ label, value, options, onChange, compact }: { label: string; value: T; options: Array<{ value: T; label: string }>; onChange: (v: T) => void; compact: boolean }) {
  return (
    <fieldset>
      <legend className={LEGEND}>{label}</legend>
      <div className={`flex flex-wrap ${compact ? 'gap-1' : 'gap-1.5'}`}>
        {options.map((o) => {
          const active = o.value === value;
          return (
            <button
              key={o.value}
              type="button"
              aria-pressed={active}
              onClick={() => onChange(o.value)}
              className={`inline-flex items-center gap-1 ${compact ? 'px-2 py-1 max-md:py-2' : 'px-3 py-1.5'} rounded-md border text-xs font-semibold cursor-pointer transition ${active ? 'bg-brand border-brand text-white' : 'bg-white border-field text-slate-700 hover:bg-slate-100'}`}
            >
              {active && !compact && <Check className="w-3.5 h-3.5" aria-hidden="true" />}
              {o.label}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

/** Tema, colore, testo, righe e larghezza: gli stessi comandi in Preferenze e, con `compact`, nel menu Aspetto della barra in alto. */
export function LookControls({ compact = false }: { compact?: boolean }) {
  const p = useUiPrefs();
  return (
    <>
      <Choice compact={compact} label={tr('Tema')} value={p.theme} options={THEMES} onChange={p.setTheme} />
      <fieldset>
        <legend className={LEGEND}>{tr('Colore principale')}</legend>
        <div className={`flex flex-wrap ${compact ? 'gap-1' : 'gap-2'}`}>
          {ACCENTS.map((a) => {
            const active = a.value === p.accent;
            return (
              <button
                key={a.value}
                type="button"
                aria-pressed={active}
                aria-label={compact ? a.label : undefined}
                title={compact ? a.label : undefined}
                onClick={() => p.setAccent(a.value)}
                className={`inline-flex items-center gap-2 ${compact ? 'p-1' : 'pl-1.5 pr-3 py-1.5'} rounded-md border text-xs font-semibold cursor-pointer transition ${active ? 'border-brand ring-2 ring-brand/40 bg-white text-slate-900' : 'border-field bg-white text-slate-700 hover:bg-slate-100'}`}
              >
                <span className="w-5 h-5 rounded-md flex items-center justify-center" style={{ background: a.swatch }} aria-hidden="true">
                  {active && <Check className="w-3.5 h-3.5 text-white" />}
                </span>
                {!compact && a.label}
              </button>
            );
          })}
        </div>
      </fieldset>
      <Choice compact={compact} label={tr('Dimensione del testo')} value={p.text} options={TEXT_SIZES} onChange={p.setText} />
      <Choice compact={compact} label={compact ? tr('Spazio tra le righe') : tr('Spazio tra le righe di tabelle ed elenchi')} value={p.density} options={DENSITIES} onChange={p.setDensity} />
      {/* Nel menu senza i pixel, per stare su una riga; su telefono la larghezza non cambia nulla */}
      <div className={compact ? 'max-md:hidden' : undefined}>
        <Choice compact={compact} label={tr('Larghezza delle pagine')} value={p.width} options={compact ? WIDTHS.map((w) => ({ ...w, label: w.label.replace(/ \(.*\)$/, '') })) : WIDTHS} onChange={p.setWidth} />
      </div>
    </>
  );
}
