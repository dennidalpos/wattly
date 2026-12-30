import { tr } from '../i18n';

export type SceneName = 'grid' | 'waves' | 'wind' | 'solar' | 'plasma' | 'city';
export type SceneChoice = SceneName | 'rotate';

export const LOGIN_SCENES: Array<{ value: SceneChoice; label: string }> = [
  { value: 'grid', label: tr('Rete elettrica') },
  { value: 'waves', label: tr('Onde trifase') },
  { value: 'wind', label: tr('Parco eolico') },
  { value: 'solar', label: tr('Campo solare') },
  { value: 'plasma', label: tr('Plasma') },
  { value: 'city', label: tr('Città dei consumi') },
  { value: 'rotate', label: tr('A rotazione') }
];
const NAMES = LOGIN_SCENES.map((s) => s.value).filter((v): v is SceneName => v !== 'rotate');

/** Scelta dell'ultimo utente entrato da questo PC: prima dell'accesso non si sa ancora chi sta per entrare. */
const KEY = 'ui.loginScene';
const LAST = 'ui.loginScene.last';

export function rememberScene(choice: SceneChoice, still: boolean): void {
  try { localStorage.setItem(KEY, JSON.stringify({ choice, still })); } catch { /* memoria del browser non disponibile */ }
}

/** Scena da mostrare adesso; a rotazione ne esce ogni volta una diversa da quella di prima. */
export function rememberedScene(): { name: SceneName; still: boolean } {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || 'null') as { choice?: unknown; still?: unknown } | null;
    const still = saved?.still === true;
    if (saved?.choice !== 'rotate') return { name: NAMES.find((n) => n === saved?.choice) ?? 'grid', still };
    const others = NAMES.filter((n) => n !== localStorage.getItem(LAST));
    const name = others[Math.floor(Math.random() * others.length)];
    localStorage.setItem(LAST, name);
    return { name, still };
  } catch { return { name: 'grid', still: false }; }
}
