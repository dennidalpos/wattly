/**
 * Etichette dei clienti (clients.tags): un testo solo, voci separate da «, ». Virgola, punto e virgola e a capo separano,
 * quindi un'etichetta non può contenerli. I confronti ignorano maiuscole e forma degli accenti, fatti in JavaScript
 * perché LOWER di SQLite conosce solo l'ASCII.
 */
export const TAG_MAX_LENGTH = 40;
export const TAGS_MAX = 20;
export const TAG_TOO_LONG = `Etichetta troppo lunga (massimo ${TAG_MAX_LENGTH} caratteri)`;
export const TAGS_TOO_MANY = `Troppe etichette: massimo ${TAGS_MAX} per cliente`;

export const tagKey = (tag: string): string => tag.normalize('NFC').toLocaleLowerCase('it');

/** Voci pulite, senza doppioni: resta la prima scrittura di ognuna. */
export function parseTags(value: unknown): string[] {
  const parts = (Array.isArray(value) ? value : [value]).flatMap((v) => (typeof v === 'string' ? v.split(/[,;\r\n]+/) : []));
  const out = new Map<string, string>();
  for (const part of parts) {
    const tag = part.replace(/\s+/g, ' ').trim();
    if (tag && !out.has(tagKey(tag))) out.set(tagKey(tag), tag);
  }
  return [...out.values()];
}

/** Il testo da salvare; senza etichette null. */
export const formatTags = (tags: string[]): string | null => parseTags(tags).join(', ') || null;

export function tagsError(tags: string[]): string | null {
  if (tags.some((t) => t.length > TAG_MAX_LENGTH)) return TAG_TOO_LONG;
  return tags.length > TAGS_MAX ? TAGS_TOO_MANY : null;
}

export const hasTag = (value: unknown, tag: string): boolean => parseTags(value).some((t) => tagKey(t) === tagKey(tag.replace(/\s+/g, ' ').trim()));
export const addTags = (value: unknown, added: unknown): string[] => parseTags([...parseTags(value), ...parseTags(added)]);
export function removeTag(value: unknown, tag: string): string[] {
  const gone = new Set(parseTags(tag).map(tagKey));
  return parseTags(value).filter((t) => !gone.has(tagKey(t)));
}
