import type { NextFunction, Request, Response } from 'express';
import { messageToEnglish } from '../../../shared/src/messages-en.js';

/**
 * Lingua delle risposte: con l'intestazione `X-Wattly-Lang: en` i messaggi del server arrivano in inglese.
 * Si traducono solo i campi di testo pensati per la lettura; nomi, codici, note e valori salvati non cambiano,
 * così rimandare indietro una risposta non modifica i dati.
 */
const TEXT_FIELDS = new Set(['error', 'message', 'detail', 'title', 'description', 'label', 'note', 'how', 'snippet', 'reason', 'warnings', 'roleName', 'newRole']);

function translate(value: unknown, field = ''): unknown {
  if (typeof value === 'string') return TEXT_FIELDS.has(field) ? messageToEnglish(value) : value;
  if (Array.isArray(value)) return value.map((v) => translate(v, field));
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) !== Date.prototype) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, translate(v, k)]));
  }
  return value;
}

export function responseLanguage(req: Request, res: Response, next: NextFunction) {
  if (req.get('X-Wattly-Lang') === 'en') {
    const json = res.json.bind(res);
    res.json = (body?: unknown) => json(translate(body));
  }
  next();
}
