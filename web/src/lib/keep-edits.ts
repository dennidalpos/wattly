/** I dati di adesso, con i campi che nel modulo sono cambiati rispetto a `before`: ciò che si scrive mentre si salva o si rilegge resta. */
export const keepEdits = <T extends object>(form: T, before: T, now: T): T => ({
  ...now,
  ...Object.fromEntries(Object.entries(form).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify((before as Record<string, unknown>)[k])))
});
