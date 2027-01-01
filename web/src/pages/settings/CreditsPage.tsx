import { useMemo } from 'react';
import { ExternalLink } from 'lucide-react';
import { CardHeader, DataTable, cardClass, useDataTable, type DataColumn } from '../../components/ui';
import { RestartButton } from '../../components/layout/RestartButton';
import { tr } from '../../i18n';

const REPO_URL = 'https://github.com/dennidalpos/wattly';
const DEVELOPER = { name: 'Danny Perondi', url: 'https://github.com/dennidalpos' };

/** Descrizione e sito delle librerie usate; versione e licenza vengono dai pacchetti installati (vite.config.ts). */
const ABOUT: Record<string, { what: string; url: string }> = {
  react: { what: tr('Interfaccia a componenti'), url: 'https://react.dev' },
  'react-dom': { what: tr('React per il browser'), url: 'https://react.dev' },
  'react-router-dom': { what: tr('Pagine e indirizzi'), url: 'https://reactrouter.com' },
  leaflet: { what: tr('Mappa degli indirizzi'), url: 'https://leafletjs.com' },
  'lucide-react': { what: tr('Icone'), url: 'https://lucide.dev' },
  tailwindcss: { what: tr('Stili e colori'), url: 'https://tailwindcss.com' },
  '@tailwindcss/postcss': { what: tr('Stili e colori'), url: 'https://tailwindcss.com' },
  vite: { what: tr('Compilazione dell\'interfaccia'), url: 'https://vite.dev' },
  '@vitejs/plugin-react': { what: tr('Compilazione dell\'interfaccia'), url: 'https://github.com/vitejs/vite-plugin-react' },
  typescript: { what: tr('Linguaggio con i tipi'), url: 'https://www.typescriptlang.org' },
  express: { what: tr('Server web'), url: 'https://expressjs.com' },
  'cookie-parser': { what: tr('Sessioni di accesso'), url: 'https://github.com/expressjs/cookie-parser' },
  multer: { what: tr('Caricamento dei file'), url: 'https://github.com/expressjs/multer' },
  'drizzle-orm': { what: tr('Accesso al database'), url: 'https://orm.drizzle.team' },
  zod: { what: tr('Controllo dei dati ricevuti'), url: 'https://zod.dev' },
  exceljs: { what: tr('Import ed export Excel'), url: 'https://github.com/exceljs/exceljs' },
  archiver: { what: tr('Archivi ZIP delle copie di sicurezza'), url: 'https://github.com/archiverjs/node-archiver' },
  'pdf-lib': { what: tr('Compilazione dei moduli PDF'), url: 'https://pdf-lib.js.org' },
  'pdfjs-dist': { what: tr('Lettura del testo dei PDF'), url: 'https://mozilla.github.io/pdf.js/' },
  'tesseract.js': { what: tr('Lettura del testo da foto e scansioni'), url: 'https://github.com/naptha/tesseract.js' },
  '@tesseract.js-data/ita': { what: tr('Dati per leggere i testi in italiano'), url: 'https://github.com/naptha/tessdata' },
  '@napi-rs/canvas': { what: tr('Preparazione delle immagini da leggere'), url: 'https://github.com/Brooooooklyn/canvas' },
  'heic-decode': { what: tr('Apertura delle foto HEIC'), url: 'https://github.com/catdad-experiments/heic-decode' },
  'libheif-js': { what: tr('Apertura delle foto HEIC'), url: 'https://github.com/catdad-experiments/libheif-js' },
  nodemailer: { what: tr('Invio delle email di avviso'), url: 'https://nodemailer.com' },
  tsx: { what: tr('Avvio del server dai sorgenti'), url: 'https://tsx.is' }
};

/** Componenti di base che non sono pacchetti npm. */
const PLATFORM = [
  { name: 'Node.js', what: tr('Esegue il server'), license: 'MIT', url: 'https://nodejs.org' },
  { name: 'Electron', what: tr('Finestra di Wattly, con Chromium (solo nell\'app per Windows)'), license: tr('MIT; Chromium: BSD e altre'), url: 'https://www.electronjs.org' },
  { name: 'SQLite', what: tr('Database (incluso in Node.js)'), license: tr('Pubblico dominio'), url: 'https://sqlite.org' },
  { name: 'OpenStreetMap', what: tr('Dati e immagini della mappa'), license: 'ODbL', url: 'https://www.openstreetmap.org/copyright' }
];

interface Row { name: string; version: string; license: string; what: string; url: string; where: string; platform?: boolean }

const columns: DataColumn<Row, 'name' | 'what' | 'where' | 'version' | 'license'>[] = [
  {
    // Node.js, Electron e SQLite prima delle librerie
    key: 'name', label: tr('Libreria'), primary: true, sortValue: (r) => `${r.platform ? 0 : 1}${r.name.toLowerCase()}`,
    render: (r) => r.url
      ? <a href={r.url} target="_blank" rel="noreferrer" className="font-semibold text-brand tap-link hover:underline inline-flex items-center gap-1">{r.name} <ExternalLink className="w-3 h-3" aria-hidden="true" /></a>
      : <span className="font-semibold">{r.name}</span>
  },
  { key: 'what', label: tr('A cosa serve'), render: (r) => r.what, sortValue: (r) => r.what },
  { key: 'where', label: tr('Dove'), render: (r) => r.where, sortValue: (r) => r.where },
  { key: 'version', label: tr('Versione'), render: (r) => <span className="font-mono">{r.version}</span> },
  { key: 'license', label: tr('Licenza'), render: (r) => <span className="font-medium">{r.license || '—'}</span>, sortValue: (r) => r.license }
];

const WHERE = { web: tr('Interfaccia'), server: tr('Server') };

/** Informazioni sul gestionale: versione, sviluppatore, licenza e librerie open source usate con le loro licenze. */
export function CreditsPage() {
  const rows = useMemo<Row[]>(() => {
    const seen = new Set<string>();
    const libs: Row[] = [];
    for (const c of __WATTLY_CREDITS__) {
      const key = `${c.name}|${c.part}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const about = ABOUT[c.name];
      libs.push({
        name: c.name,
        version: c.version,
        license: c.license,
        what: about?.what ?? '',
        url: about?.url ?? `https://www.npmjs.com/package/${c.name}`,
        where: c.dev ? tr('{{part}}, solo per compilare', { part: WHERE[c.part] }) : WHERE[c.part]
      });
    }
    return [...PLATFORM.map((p) => ({ ...p, version: '', where: tr('Piattaforma'), platform: true })), ...libs];
  }, []);
  const table = useDataTable({ rows, columns, rowKey: (r) => `${r.name}|${r.where}` });

  return (
    <div className="space-y-4 max-w-5xl page-measure">
      <div className="grid md:grid-cols-3 gap-4">
        <section className={cardClass}>
          <CardHeader level={3} title="Wattly" />
          <div className="p-4 text-xs space-y-1.5">
            <p>{tr('Gestionale per agenti plurimandatari di luce e gas: clienti, forniture, pratiche, scadenze, provvigioni, moduli.')}</p>
            <p>{tr('Versione')} <strong className="font-mono">{__WATTLY_VERSION__}</strong>{__WATTLY_BUILD__ && <span className="text-muted font-mono">{tr(' · build {{n}} · {{commit}}', { n: __WATTLY_BUILD__, commit: __WATTLY_COMMIT__ })}</span>}</p>
            <a href={REPO_URL} target="_blank" rel="noreferrer" className="font-semibold text-brand tap-link hover:underline inline-flex items-center gap-1">{tr('Codice sorgente su GitHub')} <ExternalLink className="w-3 h-3" aria-hidden="true" /></a>
            <div className="pt-1"><RestartButton /></div>
          </div>
        </section>
        <section className={cardClass}>
          <CardHeader level={3} title={tr('Sviluppo')} />
          <div className="p-4 text-xs space-y-1.5">
            <p className="text-sm font-semibold text-slate-900">{DEVELOPER.name}</p>
            <p className="text-muted">{tr('Ideazione, sviluppo e manutenzione')}</p>
            <a href={DEVELOPER.url} target="_blank" rel="noreferrer" className="font-semibold text-brand tap-link hover:underline inline-flex items-center gap-1">github.com/dennidalpos <ExternalLink className="w-3 h-3" aria-hidden="true" /></a>
          </div>
        </section>
        <section className={cardClass}>
          <CardHeader level={3} title={tr('Licenza')} />
          <div className="p-4 text-xs space-y-1.5">
            <p><strong>MIT</strong> · © 2026 {DEVELOPER.name}</p>
            <p className="text-muted">{tr('Si può usare, modificare e distribuire liberamente, mantenendo l\'avviso di copyright. Nessuna garanzia.')}</p>
            <a href={`${REPO_URL}/blob/main/LICENSE`} target="_blank" rel="noreferrer" className="font-semibold text-brand tap-link hover:underline inline-flex items-center gap-1">{tr('Testo della licenza')} <ExternalLink className="w-3 h-3" aria-hidden="true" /></a>
          </div>
        </section>
      </div>

      <section className={`${cardClass} overflow-hidden`}>
        <CardHeader level={3}
          title={tr('Librerie open source')}
          count={rows.length}
          info={tr('Le librerie usate direttamente (e quelle indirette che chiedono di essere citate), con la versione installata e la licenza del pacchetto. Ognuna porta con sé altre librerie minori, elencate nei file package-lock.json del codice sorgente.')}
        />
        <DataTable table={table} caption={tr('Librerie open source')} selectable={false} />
      </section>

      <p className="text-xs text-muted">{tr('Grazie a chi sviluppa e mantiene queste librerie.')}</p>
    </div>
  );
}
