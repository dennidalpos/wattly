import { useState } from 'react';
import { Check } from 'lucide-react';
import { ACCENTS, CORNERS, DENSITIES, FONTS, SIDEBAR_STYLES, TEXT_SIZES, THEMES, TOGGLES, WIDTHS, useUiPrefs } from '../../lib/ui-prefs';
import { LOGIN_SCENES, type SceneChoice, type SceneName } from '../../lib/login-scene';
import { SceneView } from './LoginScene';
import { choiceClass } from '../ui';
import { tr } from '../../i18n';

const LEGEND = 'block text-xs font-semibold text-slate-600 mb-1';

/** Scelta a pulsanti (uno solo attivo), per opzioni brevi da vedere tutte insieme. */
function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Array<{ value: T; label: string }>; onChange: (v: T) => void }) {
  return (
    <fieldset>
      <legend className={LEGEND}>{label}</legend>
      <div className="flex flex-wrap gap-1.5">
        {options.map((o) => {
          const active = o.value === value;
          return (
            <button
              key={o.value}
              type="button"
              aria-pressed={active}
              onClick={() => onChange(o.value)}
              className={`inline-flex items-center gap-1 ${choiceClass(active)}`}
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

/** Misura con cui si disegna un'anteprima, poi rimpicciolita: la scena si vede intera. */
const PREVIEW = { w: 640, h: 360 };

/** Schermate di accesso con la loro anteprima, che si anima sotto il puntatore o con il fuoco. */
function SceneChoices({ value, still, onChange }: { value: SceneChoice; still: boolean; onChange: (v: SceneChoice) => void }) {
  const [live, setLive] = useState<SceneChoice | null>(null);
  const width = 152;
  const k = width / PREVIEW.w;
  return (
    <fieldset>
      <legend className={LEGEND}>{tr('Schermata di accesso')}</legend>
      <div className="flex flex-wrap gap-2.5">
        {LOGIN_SCENES.map((s) => {
          const active = s.value === value;
          const shown = s.value === 'rotate' ? LOGIN_SCENES.filter((x) => x.value !== 'rotate').map((x) => x.value as SceneName) : [s.value];
          const scale = shown.length > 1 ? k / 2 : k;
          return (
            <button key={s.value} type="button" aria-pressed={active} onClick={() => onChange(s.value)} style={{ width: width + 2 }}
              onPointerEnter={() => setLive(s.value)} onPointerLeave={() => setLive(null)} onFocus={() => setLive(s.value)} onBlur={() => setLive(null)}
              className={`rounded-md border overflow-hidden text-xs font-semibold text-left cursor-pointer focus-ring ${active ? 'border-brand ring-2 ring-brand/40 text-brand-strong' : 'border-field text-slate-700'}`}>
              <span aria-hidden="true" className={`block relative overflow-hidden bg-(--wl-slate-950) ${shown.length > 1 ? 'grid grid-cols-3' : ''}`} style={{ height: Math.round(PREVIEW.h * k) }}>
                {shown.map((name) => (
                  <span key={name} className="relative block h-full overflow-hidden">
                    <span className="absolute left-0 top-0 block origin-top-left" style={{ width: PREVIEW.w, height: PREVIEW.h, transform: `scale(${scale})` }}>
                      <SceneView name={name} box still={still || live !== s.value || shown.length > 1} />
                    </span>
                  </span>
                ))}
              </span>
              <span className="flex items-center gap-1 leading-tight whitespace-nowrap px-1.5 py-1">
                {active && <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
                {s.label}
              </span>
            </button>
          );
        })}
      </div>
      <p className="mt-1 text-xs text-muted">{tr('Si vede quando entri. Prima dell\'accesso questo PC mostra quella dell\'ultimo utente.')}</p>
    </fieldset>
  );
}

/** Tema, colore, testo, righe, larghezza, spigoli, barra laterale e carattere: i comandi di aspetto in Preferenze. */
export function LookControls() {
  const p = useUiPrefs();
  const toggle = (label: string, on: boolean, set: (v: boolean) => void) => (
    <Choice<'on' | 'off'> label={label} value={on ? 'on' : 'off'} options={TOGGLES} onChange={(v) => set(v === 'on')} />
  );
  return (
    <>
      <Choice label={tr('Tema')} value={p.theme} options={THEMES} onChange={p.setTheme} />
      <fieldset>
        <legend className={LEGEND}>{tr('Colore principale')}</legend>
        <div className="flex flex-wrap gap-2">
          {ACCENTS.map((a) => {
            const active = a.value === p.accent;
            return (
              <button
                key={a.value}
                type="button"
                aria-pressed={active}
                onClick={() => p.setAccent(a.value)}
                className={`inline-flex items-center gap-2 pl-1.5 pr-3 py-1.5 rounded-md border text-xs font-semibold cursor-pointer transition ${active ? 'border-brand ring-2 ring-brand/40 bg-white text-slate-900' : 'border-field bg-white text-slate-700 hover:bg-slate-100'}`}
              >
                <span className="w-5 h-5 rounded-md flex items-center justify-center" style={{ background: a.swatch }} aria-hidden="true">
                  {active && <Check className="w-3.5 h-3.5 text-white" strokeWidth={2.75} />}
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
      <Choice label={tr('Spigoli')} value={p.corners} options={CORNERS} onChange={p.setCorners} />
      <Choice label={tr('Barra laterale')} value={p.sidebar} options={SIDEBAR_STYLES} onChange={p.setSidebar} />
      <Choice label={tr('Carattere')} value={p.font} options={FONTS} onChange={p.setFont} />
      {toggle(tr('Righe alternate nelle tabelle'), p.zebra, p.setZebra)}
      {toggle(tr('Numero di riga nelle tabelle'), p.rowNumbers, p.setRowNumbers)}
      {toggle(tr('Meno animazioni'), p.reduceMotion, p.setReduceMotion)}
      <SceneChoices value={p.loginScene} still={p.reduceMotion} onChange={p.setLoginScene} />
    </>
  );
}
