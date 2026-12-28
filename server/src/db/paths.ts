// Cartelle del programma e dei dati. A parte da connection.ts, che appena importato apre il database: lo scambio di un ripristino viene prima.
import path from 'node:path';

// Sorgenti: app/server/src/db → app. Compilato: app/server/dist/server/src/db → app/server/dist → app.
const ROOT_GUESS = path.resolve(import.meta.dirname, '../../..');
export const APP_ROOT = path.basename(ROOT_GUESS) === 'dist' ? path.resolve(ROOT_GUESS, '../..') : ROOT_GUESS;
export const DATA_DIR = process.env.APP_DATA_DIR ? path.resolve(process.env.APP_DATA_DIR) : path.join(APP_ROOT, 'data');
