// Avvio del server compilato dai sorgenti (npm run start, avvia_app.bat): resta in questa finestra e lo riaccende quando dalle
// Impostazioni si sceglie «Riavvia Wattly». I dati sono in data/, o nella cartella indicata con APP_DATA_DIR.
import path from 'node:path';
import { connectRunning, keepServerOn, text } from './tieni-acceso.mjs';

const APP = path.resolve(import.meta.dirname, '..');
const DATA = process.env.APP_DATA_DIR ? path.resolve(process.env.APP_DATA_DIR) : path.join(APP, 'data');

// La porta non basta: mentre il server riparte è libera
const running = await connectRunning(DATA);
if (running) {
  console.error(text(`Wattly è già acceso con questi dati: ${DATA}`, `Wattly is already running on these data: ${DATA}`));
  process.exit(1);
}
const server = await keepServerOn({ entry: path.join(APP, 'server', 'dist', 'server', 'src', 'index.js'), data: DATA });
process.exit((await server.finished).code);
