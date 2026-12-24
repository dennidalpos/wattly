// Eseguito da npm prima di `npm run build`, `build:web` e `build:server` dalla cartella del progetto.
import { fermaSeAcceso } from './porta-libera.mjs';

await fermaSeAcceso('Se il Wattly acceso è di un\'altra cartella (si compila in una copia), indicare un\'altra porta, per esempio PORT=3001 (PowerShell: $env:PORT=3001).');
