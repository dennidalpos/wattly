/** Voci del menu laterale: quali sezioni e quali pagine si vedono, che cosa è aperto e dove ci si trova. Solo calcolo: lo prova `server/test/side-menu.test.ts`. */
interface Page { to: string; hidden?: boolean }
interface Section { base: string; pages: Page[] }

/**
 * Una sezione senza pagine per questo utente non c'è; le altre portano alla prima. Le sottovoci ci sono da due pagine in su, come le linguette, e mai
 * nel menu a icone. Con le voci espanse ogni sezione è aperta, salvo quelle in `changed`; collassate, sono aperte quella in cui ci si trova
 * (salvo `folded`, chiusa a mano finché ci si resta) e quelle in `changed`.
 */
export function sideMenu<S extends Section>(sections: S[], pathname: string, { expanded = false, changed = [], folded = '', mini = false }: { expanded?: boolean; changed?: string[]; folded?: string; mini?: boolean } = {}) {
  const here = pathname.replace(/(.)\/+$/, '$1');
  return sections.flatMap((s) => {
    const visible = s.pages.filter((p) => !p.hidden) as S['pages'];
    if (!visible.length) return [];
    const entries = mini || visible.length < 2 ? [] : visible.map((p) => ({ ...p, current: p.to === here } as S['pages'][number] & { current: boolean }));
    const inside = here === s.base || (s.base !== '/' && here.startsWith(`${s.base}/`));
    const open = expanded ? !changed.includes(s.base) : inside ? folded !== s.base : changed.includes(s.base);
    // `page` sta su una voce sola: sulla sottovoce, se si vede, altrimenti sulla sezione
    const current = inside ? (open && entries.some((e) => e.current) ? 'true' as const : 'page' as const) : undefined;
    return [{ ...s, to: visible[0].to, entries, open, inside, current }];
  });
}

/** Le sezioni diverse dalla scelta generale, dopo aver premuto il pulsante di una. */
export const toggleSection = (changed: string[], base: string): string[] => (changed.includes(base) ? changed.filter((b) => b !== base) : [...changed, base]);
