import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const readJson = (p: string) => JSON.parse(fs.readFileSync(p, 'utf8'));

/** Numero di build (commit raggiunti da HEAD) e commit breve: vuoti se la cartella non è un checkout git. */
function buildInfo() {
  try {
    const cwd = here('..');
    const git = (args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
    return { build: git(['rev-list', '--count', 'HEAD']), commit: git(['rev-parse', '--short', 'HEAD']) };
  } catch {
    return { build: '', commit: '' };
  }
}
const BUILD = buildInfo();

/**
 * Librerie usate da interfaccia e server, per Impostazioni → Informazioni e crediti: versione installata
 * (o, se la cartella node_modules manca, quella richiesta in package.json) e licenza dichiarata dal pacchetto.
 */
function credits() {
  const out: Array<{ name: string; version: string; license: string; part: 'web' | 'server'; dev: boolean }> = [];
  for (const part of ['web', 'server'] as const) {
    const dir = here(part === 'web' ? './' : '../server/');
    const pkg = readJson(`${dir}package.json`);
    for (const [deps, dev] of [[pkg.dependencies ?? {}, false], [pkg.devDependencies ?? {}, true]] as const) {
      for (const [name, range] of Object.entries(deps as Record<string, string>)) {
        if (name.startsWith('@types/')) continue;
        let version = String(range).replace(/^[\^~>=]+/, '');
        let license = '';
        try {
          const installed = readJson(`${dir}node_modules/${name}/package.json`);
          version = installed.version;
          license = typeof installed.license === 'string' ? installed.license : '';
        } catch { /* non installato qui: resta la versione richiesta */ }
        out.push({ name, version, license, part, dev });
      }
    }
  }
  // Libreria indiretta (usata da heic-decode) con licenza LGPL, che chiede di essere citata
  try {
    const { version, license } = readJson(here('../server/node_modules/libheif-js/package.json'));
    out.push({ name: 'libheif-js', version, license, part: 'server', dev: false });
  } catch { /* non installata qui */ }
  return out;
}

export default defineConfig({
  plugins: [react()],
  define: {
    __WATTLY_VERSION__: JSON.stringify(readJson(here('../package.json')).version),
    __WATTLY_BUILD__: JSON.stringify(BUILD.build),
    __WATTLY_COMMIT__: JSON.stringify(BUILD.commit),
    __WATTLY_CREDITS__: JSON.stringify(credits())
  },
  resolve: {
    alias: {
      '@shared': here('../shared/src')
    }
  },
  build: {
    rolldownOptions: {
      output: {
        // Librerie di base in un file proprio: cambiano di rado e restano nella memoria del browser tra un aggiornamento e l'altro
        codeSplitting: { groups: [{ name: 'vendor', test: /node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/ }] }
      }
    }
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        // Resta l'indirizzo chiesto dal browser: la prima password si accetta solo se nome e sito di partenza coincidono
        changeOrigin: false
      }
    }
  }
});
