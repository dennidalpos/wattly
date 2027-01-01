# Contributing

Thank you for your interest. Before opening a pull request, read the technical notes in
[README.md](README.md#for-developers). Issues and pull requests are welcome in English or Italian.

## Set up

1. Node.js 24 or later (on Windows, Microsoft Edge is needed to generate the PDF templates).
2. From the project folder: `npm run prepara` (installs dependencies and builds).
3. Start with `npm run start`, then open `http://localhost:3000` and choose the administrator's password (new data have none).
   With `npm run dev` and `npm run dev:web` the same page is at `http://localhost:5173`; do not open Vite to the network (`--host`) before the password is chosen, since the server sees every visitor of Vite as this PC. Tests use `adminSession` in `tests/helpers.mjs`.

To try the app on made-up data, run `npm run demo` after a build.

To try an empty installation without touching your own data, set `APP_DATA_DIR` to a temporary folder and `PORT` to something
other than 3000.

## Before you submit

- Run `npm install` in the root folder once (it installs the linter), `npm run build` (it stops while Wattly is running: close it, or set another `PORT` if it runs from another folder), then `npm run verifica`: it must end with `VERIFICA: TUTTO OK` (it uses only made-up data in temporary folders).
- Every change to the database structure is a new numbered version in `server/src/db/versions.ts`, also described in
  `server/src/db/schema.ts`. See *Database changes* below.
- Server services and interface components are grouped by area (`server/src/services/<area>`, `web/src/components/<area>`, listed in the README under *Folders*): put a new file in the
  matching folder, not next to the folders.
- New interface texts are written in Italian and go through `tr()`.
- A document docked beside a page narrows it without narrowing the window: pages that can have one choose their columns from their own width (`@container`, `@min-[…rem]:`), not from the screen (`md:`, `lg:`). Check them at 1366 px with a document open.
- The groups of `tests/ui_e2e.mjs` run at the same time on the same data: a check creates what it needs, counts only what other groups cannot change
  (to compare two counters, read the server before and after the page and compare only when the two readings are equal),
  and waits for the element it reads, not just for the page address. Look for the record the check has just changed, never for the first of its kind: another group may have created one. Wait for the result, such as the number of requests made, not for something that passes, such as a progress bar: with made-up services it can be over before the check looks. A success notice closes after 4.5 seconds: start looking for it at the click, as `tests/viewer_look_e2e.mjs` does. One group per processor is open at a time: `GRUPPI_INSIEME=4` gives the pace of
  the GitHub runners. A wait that times out prints what the page was showing and the requests still pending.
  After opening a side panel, wait for the panel itself: the list behind it can have a filter with the same label as a field, such as *Stato*, and the test would change that one.
  `SOLO_GRUPPI='GroupA|GroupB'` runs only the named groups while debugging; `UI_SHARD=1/2` / `2/2` with distinct `UI_PORTA` (used by `tests/run-all.mjs` on ports `3430` and `3490`) splits the suite deterministically across isolated databases. Some groups also start servers on fixed ports (3432, 3433, 3446): never run the same group in two processes at once, or one fails with *prima password: 404*.
- `tests/run-all.mjs` marks the four browser/Electron/multi-server steps (`ui_e2e` shards, `restore_server_e2e`, `desktop_e2e`) as `heavy: true` so at most one runs at a time alongside lighter checks, avoiding CPU contention on 4-vCPU runners. Inside `tests/desktop_e2e.mjs` and `tests/restore_server_e2e.mjs`, sub-suites are also capped (2 concurrent on 4-vCPU runners).
- Do not take screenshots or start other test browsers during `npm run verifica`: its last step counts the temporary folders left behind and would report yours
  (a browser folder still held open is tried again for 15 seconds). Never run the same test twice at once, not even from two copies of the project: its ports are fixed.
  If browser waits time out,
  run it again with a lower `VERIFICA_PARALLELE`: the default is at most 4, and a higher value can saturate the processor and make waits time out. If only `ui_e2e` times out at the sign-in page (*pagina caricata*) with no request pending, set `GRUPPI_INSIEME=4` too: on a PC with 16 processors Edge was seen to freeze for about 15 seconds while 16 pages opened together, and not with 8. The checks are the same. If the browser closes or a page crashes, the test stops at once with `browser chiuso` or `pagina del browser caduta`.
- `desktop/` is the Windows window of the installed version (Electron). Sources run without it. `tests/desktop_e2e.mjs` needs Electron: extract the official
  `electron-v…-win32-x64.zip` in a folder outside the project and put its path in `WATTLY_ELECTRON`; without it the check is skipped and says so. The Setup includes this window from 1.5.0.
  `PROVA=troubles` (or the name of another part) runs only that part; `WATTLY_DESKTOP_PORT` moves its ports (3500 to 3510) when another program uses them. The parts run together: only the one that tries `Wattly.exe` has it in its program folder, because the closing command waits up to 15 seconds for that file to be free. The server closes after 10 seconds even if a request is still open, and on GitHub a second start can take longer: a check that needs the program *while it is closing* calls `app.hold()` first and `app.letGo()` at the end, instead of counting on time. The GitHub PC is much slower than yours: before you push a change to the window or to how the server closes, run it a few times
  on two processors only. In PowerShell: `[Diagnostics.Process]::GetCurrentProcess().ProcessorAffinity = [IntPtr]3`, then the test from the same window. Two defects of 1.5.0 showed up only that way.
- The GitHub runners use Windows in English: a check on a text that follows the Windows language (the start window, `scripts/windows/avvia_installato.mjs`) must accept both.
- Checks must give the same result on any day, also on 1 January: build past dates with `localDay(-n)`, never from fixed months of the current year, which may still be in the future.
- A red GitHub run can depend on time alone. Read the failed step and compare its duration with the last green runs; if the commit does not touch that part, run the failed job again on the
  same commit, and write down what failed. Do not raise a time limit or repeat a request in the test without knowing the cause.
- A key pressed right after typing reaches the page before React effects have run: tell the panel about unsaved text in `onChange`, not in an effect, or an immediate Esc closes it without asking.
- `tests/image_text_e2e.mjs` reads a generated image with the Windows OCR; without an OCR language in Windows it is skipped and says so. In made-up texts for it avoid short capital words such as `DI`: in Arial a capital I looks like a lower-case L.
- Test programs run at the same time: a new one needs a port that no other uses (search `tests/` for the number) and a line in `tests/run-all.mjs`. A fix comes with a check that fails on the old code.
- README screenshots are in `docs/images`: retake them with `npm run schermate` (made-up data only, QHD, each page fully in view) when a screen shown there changes noticeably.
- No real data in commits: no databases, client documents, keys or certificates (`data/` is excluded by `.gitignore`).
- No third-party material in commits: supplier logos, price lists, PDF templates, map images, fonts or pictures you do not own. Each agent adds
  them to their own installation, where they stay in `data/`. `npm run controllo` (also part of `npm run verifica` and of the GitHub checks) refuses images,
  documents and private files that are not expected: run it before every push, and check by eye that the text has no personal data.
- No agency or supplier names in interface texts: they come from the settings and the catalog. Code for a specific supplier or
  portal belongs in a [module](#modules).

## Modules

A module is a folder `<data>/moduli/<id>/` with plain JavaScript (ES modules), already compiled: no TypeScript and no `node_modules` of its own. What it is for and how
it is installed is in the README, under *Modules*.

`modulo.json`:

```json
{ "id": "my-module", "name": "My module", "version": "1.0.0", "wattly": "1.4.0", "description": "Optional, one line" }
```

`id` is the name of the folder (lower-case letters, digits and hyphens); `wattly` is the oldest Wattly version it works with: modules came with 1.4.0, so it is never lower. Increase `version` at every change.

`index.js` exports a `WattlyModule` (`server/src/plugins/types.ts`); every part is optional:

```js
import { sqlite, HttpError } from 'wattly';
import { templates } from './templates.js';

export default {
  suppliers: [{ slug: 'example', name: 'Example', rules: { allowedProfiles: ['PRIVATE'], allowedOperations: ['SWITCH'], maxAgeYears: 80 } }],
  pdaTemplates: templates,
  supplierPatterns: [{ name: 'Example', re: /example energy/gi }],
  billHints: { distributors: [], issuerTaxIds: new Set() },
  territorial: { check: (place) => ({ status: 'OK', blockers: [], warnings: [], info: [], matches: [] }) },
  portal: { adapter: 'example-portal', site: { name: 'Example portal', url: 'https://portal.example.com' }, testLogin, startSync, getJob }
};
```

- `'wattly'` is the running program, from source or compiled: the same database connection and the same functions. Everything it offers is in `server/src/plugins/api.ts`; do not import
  other files of the program. Removing or changing something there breaks installed modules: add instead.
- `portal.adapter` is the kind of portal the connector reads, kept with each portal: do not change it once in use. Wattly decides when to update (`portal-scheduler.ts`).
- `portal.site` (optional) is the name and address of the portal. When the module is turned on Wattly creates the portal, or adopts the saved one with the same `adapter` and keeps its sign-ins, times, agencies and rows. Without it, the address is asked in the module's card. Portals are never created by hand.
- A PDA template (`server/src/pda/pda-types.ts`) is measured on one document of the supplier, `sourceFileName`: Wattly copies it once into `templates/pda`, under the name in `file`, from the documents under *Documents and CTE*. If that document is changed, replaced or withdrawn, the PDA cannot be used. When you measure the template again on the new document, give `file` a new name too, or the old copy is still used.
- Logos: a connector saves those it finds with `saveSupplierLogo`, when `wantsPortalLogo` says so; `portalLogoIsOld` tells whether a saved one is due for another reading.
- Documents withdrawn by the portal are marked with `removed_at` in `modulistica_items`, never deleted: Wattly moves them to the *History*. If a folder cannot be read, leave its documents as they are.
- The code of a module runs once, at startup, and has 10 seconds: no downloads or long work while loading. Never call `process.exit`.
- A start is confirmed after two minutes of listening (`server/src/plugins/start-guard.ts`); one that ends before, without an orderly stop, turns a module off. Ending the process from the Task Manager,
  or a restart of `npm run dev` on Windows, looks like a crash: while you write a module use Ctrl+C.
- `rules.sources` is a list of `{ file, docDate, readAt }` with days as `YYYY-MM-DD`; keys of `rules` that Wattly does not know are ignored. `territorial.check` answers at once, with all five parts: any other answer
  becomes the warning *Zones not checked*.
- `portal.getJob` returns the running update, or nothing when it has ended; if it throws, client handovers with the mandates are refused.
- No symbolic links or junctions in the folder.
- Regular expressions in `supplierPatterns` need the `g` flag: matches are counted.
- Supplier rules: a module's values are in `supplier_module_rules` (`server/src/services/suppliers/module-rules.ts`), never on the supplier. They apply to the agencies linked to its portal, or to everyone until one is linked; hand changes stay with each agency.
- Sales zones: a module that writes `territorial_rules` puts its own id in `module_id` and replaces only the rows with that id.
- `tests/modules_e2e.mjs` has complete made-up modules and one for each failure. To try yours, use a temporary `APP_DATA_DIR` and another `PORT`.

## Database changes

People update Wattly on the data they work with, or restore a backup made with an earlier version. Every change must bring that data along.

- Add a new number at the end of `MIGRATIONS`. Never edit or remove one that is already on `main`: some databases have run it and will not run it again.
- Start from what is there, not from an empty database: missing values, suppliers renamed by hand, edited rules, contracts without a mandate. A migration that moves or
  splits data keeps every value, or stops with an error: each one runs in a transaction and leaves nothing halfway.
- Before the migrations Wattly saves a copy of the database in `data/copie_aggiornamento` (`server/src/services/system/update-copy.ts`), and refuses a database newer than the last
  number in `MIGRATIONS`. Nothing may write to the database before `protectData()` in `server/src/db/init.ts`.
- Add a check in `server/test/regole.test.ts` that goes back to the previous version, puts data in it and migrates: same rows, same values.
- Before pushing, open a **copy** of a database that has been in use with the new version and compare the rows of every table, before and after. Turn off portal sync, email notices and
  backups in the copy first (README, *Second copy of the data*). Report only numbers, never its data.
- A new kind of file in the data folder must also be in the backup, in `scripts/windows/ripristina_backup.ps1` and in `server/src/services/system/restore-worker.mjs` (not `copie_aggiornamento`, which only serves to go back).

## Releases

`.github/workflows/release.yml` builds the Windows installer (`installer/`), tries it on clean runners, alone and over the previous public
version with made-up data, and, only on a `v*` tag, publishes it with its SHA256. Set the new version in the three `package.json` files
and their lockfiles (`npm version <version> --no-git-tag-version` in the root, `server` and `web`), write `docs/releases/v<version>.md` and push `main`.
Start the workflow by hand on that commit as a trial; when it and *Checks* are green, push the `v<version>` tag on the same commit.
That commit must already be on `main`, or the workflow stops at once: if the trial ran on a release branch, merge the branch (without squashing it) before you push the tag. If a new version adds or
removes rows of existing tables on purpose, list those tables in `installer/prova_aggiornamento.ps1`.
The notes file becomes the text of the release as it is: no title and no *draft* line, and *Before you update* starts from the last version **published**, not from the last number used.
At every public version check again the links and texts in `shared/src/sources.ts`, then update `SOURCES_CHECKED_ON`.

The release also has `Wattly-<version>-browser.zip`, for PCs that block the installer. `installer/prepara_zip.mjs` makes it from the installer's package, without Electron and the window; `controlla_pacchetto.mjs … --zip` refuses any
program in it other than `node.exe`, which its publisher signs: never add one of ours. `node installer/prova_zip.mjs <zip>` extracts it, starts, updates and closes it with its own data, port and shortcut folders, so you can run it on your own PC too.

The installer trial scripts (`installer/prova_*.ps1`) are only for the temporary GitHub runners: they install and remove the app and stop the Windows
desktop, so that sign-in does not start Wattly during the trial. Do not run them on your own PC. A wait that times out lists the Node processes and
what started them.

`npm run setup` builds the installer and the ZIP on your own PC (Windows x64, with Inno Setup 7.1 installed) and leaves it in `setup/`, which is not in the repository. It packages the last
commit from a temporary clean copy, with the versions and SHA256 values of `release.yml`: Node.js and Electron are downloaded once, into `setup/strumenti`. It installs and tries
nothing: for a release use the workflow. Use it only for your own trials: each build is a new file, without reputation in Windows and antivirus programs. On other PCs install only the
Setup published on GitHub.

`installer/crea_setup.ps1` runs the same build and then deletes the previous local builds (`setup/*_locale`): `-ConservaVecchi` keeps them, `-WhatIf` only shows what it would do. It never
touches `setup/*_pubblicato`, `setup/strumenti` or `setup/reinstallo`. Run it with PowerShell 7 (`pwsh -NoProfile -File installer/crea_setup.ps1`), which allows local scripts.
The local files are named `Wattly-<version>-build.<number>-Setup.exe` and `Wattly-<version>-build.<number>-browser.zip`: the number is the count of commits up to HEAD, so two builds of the same version are told apart. The published
release does not pass the build number and keeps `Wattly-<version>-Setup.exe` and `Wattly-<version>-browser.zip`. The app shows the same number and the short commit next to the version, in *Settings → About*; the build
is hidden when the sources are not a git checkout.

Do not start PowerShell with `-EncodedCommand` or `-ExecutionPolicy Bypass` from the app: antivirus programs distrust them. Pass the script as plain text with `-Command`, which the
execution policy does not block, and its values in environment variables (`server/src/services/system/folder-picker.ts`).

The release also publishes a GitHub attestation of where the installer was built: `gh attestation verify Wattly-<version>-Setup.exe --repo dennidalpos/wattly`. Run it on the published file after every release. It does not remove
Windows or antivirus notices.

`installer/prepara_pacchetto.mjs` takes two folders: Node.js for Windows, then Electron for Windows. The Electron version and its SHA256 values are pinned in
both `ci.yml` and `release.yml`: change them together. A new Electron version may also need changes to the file list in `installer/controlla_pacchetto.mjs`
and to `FUSES` in `desktop/prepara.mjs`.

Actions in the workflows are pinned by commit, with the version in a comment: when you update one, change both, in `ci.yml` and `release.yml`.

### Updating dependencies and tools

- **Node.js**: the packages ship the version pinned in `release.yml`, an LTS. *Checks* runs on the oldest version we support, so that both are tried. When you raise the minimum, change together `engines` in the three
  `package.json` files, `node-version` in `ci.yml`, `@types/node` (same major as the minimum, or newer functions would pass the type check), the READMEs, this guide and the message in `scripts/windows/ripristina_backup.ps1`.
- **Inno Setup**: version and SHA256 are in `release.yml`; `installer/setup_locale.mjs` looks for the folder of that major version. From version 7 the download name ends in `-x64.exe`.
- **npm packages**: run `npm outdated` and `npm audit` in the root, `server` and `web`. Wait until a version has been out for about a week, transitive ones included, unless it fixes a vulnerability. No alpha, beta or rc versions.
- After any of these run the full check with `WATTLY_ELECTRON` set, then start the *Release* workflow by hand: only there is the installer tried, alone and over the previous version.

## Reports

Use the templates under *Issues*. Do not open a public issue for a security problem: write privately to the project maintainer.
