# Wattly

**English** · [Italiano](README.it.md)

Wattly is a management app for teams of **multi-mandate electricity and gas sales agents** in the Italian market. It runs
on an office PC and is used over the local network (LAN). Each agent signs in with their own user and sees only their own
portfolio. If the installation has a connector for the principal's portal, agents can link their portal account to receive
contract statuses, commissions, commission plans and up-to-date forms automatically.

The app's interface and messages are in **Italian** only, as are the Excel/CSV exports and PDF forms, because they are meant for the
Italian market. The start window and the installer follow the Windows language (Italian or English).

The agency name and expiry notices are set in **Settings → Company**; the portal of a [module](#modules) and its update times in **Settings → Modules**. Several
agencies can be managed: the PDAs (supplier contract forms) show the agency name and agent code of the contract's mandate, or of the agent's mandate
for the chosen supplier (*Suppliers and agencies → Mandates*); when several agencies are possible, *Agency or direct suppliers* on the page chooses one.

## Screenshots

Made-up data.

| Today | Contracts and expiries |
|---|---|
| ![Today page: expiries, KO contracts and identity documents](docs/images/today-it.png) | ![Contracts table with expiry dates and statuses](docs/images/contracts-it.png) |
| **Clients** | **Next step for each client** |
| ![Client list with expiries, contacts and the Import and Export all buttons](docs/images/clients-it.png) | ![Client record: tabs showing what is missing, and its contracts](docs/images/client-it.png) |
| **Commissions** | **Commission plans** |
| ![Commissions: totals and figures by agency, mandate and supplier](docs/images/commissions-it.png) | ![Plans: agreed amounts by supplier, offer and client type](docs/images/plans-it.png) |
| **Documents and CTE, with the History** | **A supplier, with documents and rules** |
| ![History: expired CTEs, with the reason they are no longer used](docs/images/offers-it.png) | ![Suppliers: list and page of the chosen supplier, with contacts, documents and rules](docs/images/suppliers-it.png) |
| **Agencies with their figures** | **The space of one agency** |
| ![Agencies: overall total and the figures of each agency and of direct suppliers](docs/images/mandates-it.png) | ![An agency's space: figures, details and mandates](docs/images/affiliation-it.png) |
| **Preferences** | **On a phone** |
| ![Preferences: theme, accent color, text size, density, width and sign-in screen](docs/images/preferences-it.png) | <img src="docs/images/phone-it.png" alt="Client record on a phone" width="260"> |

## Preferences and customization

In **Settings → Profile → Preferences** each user chooses, for themselves and on every PC they sign in from:

- a **theme** (light, dark, high contrast, or the system's) and one of 5 **accent colors** (sky, green, violet, orange, slate), checked for WCAG AA contrast across all 15 theme × color combinations (and AAA in *High contrast*). Automated checks also cover semantic tones, form profile palettes (*Private*, *Condominium*, *Business*), UI borders, collapsible notices (`CollapsibleNotice`) and dark modal backdrops. Active selection surfaces stay soft and readable in dark themes (including *Slate*), primary/danger button borders match their fill, and informational notices, toasts and intermediate contract statuses (*Signed*, *In progress*, *To invoice*) use a fixed calm blue regardless of the chosen accent;
- **alternating table rows**, **row numbers** in tables on or off, and **fewer animations**. *Reset appearance*, there too, restores the starting theme, colour and layout;
- **text size**, **row spacing** in tables and lists, and **page width**;
- **scrolling boxes**: long tables and lists scroll inside their box with a fixed header, instead of making the page longer;
- **idle screen dimming**: an optional visual overlay after 1–60 minutes of inactivity (Off by default) without signing out; it wakes on any PC activity in the Wattly window and on page activity in the browser, including the mouse over a PDF, and the click or key that wakes it does nothing else. With **Ask for the password to unlock** (Off by default) the server locks the sign-in in every window until the password is typed: reloading does not bypass it, what you were writing stays and running tasks continue;
- **sign-in screen**: *Power grid*, *Three-phase waves*, *Wind farm*, *Solar field*, *Plasma*, *City of consumption* or *Rotating*, with a preview; before sign-in the PC shows the last user's choice;
- the **page after sign-in**, the **rows shown at a time** in tables, and buttons to remove remembered filters and restore columns and sorting.

Users who manage settings can also upload the **organization logo** (PNG, JPEG, WebP or SVG up to 512 KB), shown in the side menu and on
the sign-in page, behind which moves the scene chosen in the look settings; it follows the pointer and answers clicks (still when the system asks for reduced motion or with *Fewer animations*). The sign-in page is always dark, keeps the last accent color used in that browser, and prefills the **last signed-in username** (the password is always required). The side menu has seven items showing their pages as collapsible sub-items (all collapsed at first, choice remembered and expandable in Preferences) and as tabs at the top. **Collapse the menu**, at the bottom, shrinks it to icons (leaving the pages in the tabs).
The menu numbers, repeated on the tabs, are the data to correct (*Clients → To complete*), the supplies to recontact (*Contracts → Expiries*) and the KO contracts (*Contracts → List*, or beside *Portals → Contracts from the portal* if they all come from the portal), as on *Today*. They include the reversals that are only on the portal, with no contract: *List* and *Contracts from the portal* say how many and link to them. Of those on the portal only the recent ones count (signed in the last 120 days or changed in the last 7): in *Contracts from the portal* they are the *KO to handle* group, while *KO* holds them all. The **shared top bar** stays fixed at the top at a constant height across all pages (no vertical jump when switching views) and holds compact breadcrumbs (`←` arrow and non-duplicated trail preserving the real origin, consistent across *New client from bill*, panel-based *Settings* and *Forms to fill in*; on phones below 640 px it condenses to a compact `← <Origin>` return link), the page title and the page tabs styled as **outlined button labels** highlighted when active (on narrow screens the active tab scrolls automatically into view), collapsing secondary labels below `xl`/`2xl` so titles and breadcrumbs stay legible from 768 px and 1280 px upward with no horizontal overflow, keeping search, **New** (client, also from a bill, and contract), **Report issue / Screenshot** from the user menu (in-app multi-screen captures with area cropping, arrows, rectangles, text annotations and an email draft preview including captured-area specs ready to copy and paste into your mail client), **Alerts** (supplies to recontact, KO contracts, stuck contracts, portals whose last update failed) and the user menu (account, preferences, language, sign out) at hand. Each page and tab shows only information relevant to its context (secondary guides and manual instructions collapsed or tucked into `ⓘ`, agency financial KPIs limited to *Details & mandates* and *Commissions & plans*, tax notices and normative links filtered by agent figure). **Search** (`Ctrl+K`) finds clients,
supplies, contracts and pages from anywhere, within what the user can see.
*List*, *Expiries* and *Documents and CTE* keep the main filters in view and the others in the *Filters* panel, where all filters sit on a phone. The list updates while you type in the search.
**Settings → About** has the administrator's **Restart Wattly** button (everyone loses the connection for a few seconds) and shows the version (with build number and commit), developer, license and the open source libraries used, with their
versions and licenses.

## Italian terms used in the app

| Term | Meaning |
|---|---|
| POD / PDR | Identifier of an electricity / gas supply point. A POD is `IT` + 3 digits + `E` + 8 digits; those of Areti (Rome, `IT002E`) can end with 7 digits and a letter |
| CTE | *Condizioni tecnico-economiche*: the sheet with the price and conditions of an offer |
| PDA | *Proposta di abbonamento*: the supplier's contract proposal form |
| KO | A contract rejected by the supplier |
| Principal (*mandante*) | The supplier or agency the agent sells for |
| Mandate | The agreement between an agent and a supplier, direct or through an agency |
| Voltura / subentro | Change of holder of an active supply / reactivation by a new holder |
| REMI | Code of the gas delivery point that serves a municipality |

## Getting started (office server PC)

### With the installer (Windows)

1. Download `Wattly-<version>-Setup.exe` from the [latest release](https://github.com/dennidalpos/wattly/releases/latest) and run it. It needs
   64-bit Windows 10 or 11 and no administrator rights; everything it needs, Node.js too, is included.
2. The installer is not signed, so Windows may show "Windows protected your PC" with an **unknown publisher**, and an antivirus may stop it:
   see [If Windows or an antivirus blocks Wattly](#if-windows-or-an-antivirus-blocks-wattly).
3. Wattly opens in [its own window](#the-wattly-window); from other PCs use a browser at `http://<SERVER-IP>:3000`.
   The first time, Windows asks whether to allow Node.js on the private network: confirm.
4. The Start menu has *Wattly*, *Close Wattly* and *Wattly data*. To start Wattly by itself when you
   sign in to Windows, tick the box in the installer (run it again to change your mind): only the icon next to the clock appears, without a window.

The program is in `%LOCALAPPDATA%\Programs\Wattly`, your data in `%LOCALAPPDATA%\Wattly\data`. **Updating** means running the setup of the new version:
it closes Wattly properly first. Afterwards, reload the pages left open in the browser (F5). Neither updating nor uninstalling touches the data; to delete it, remove `%LOCALAPPDATA%\Wattly` by hand.
Uninstalling also removes `%LOCALAPPDATA%\Wattly\finestra`: the window's position, sign-in and cache of the pages seen, like a browser's.
Each Windows user has a separate installation and data. To move from a source copy, close Wattly and copy the contents of its `data` folder
to `%LOCALAPPDATA%\Wattly\data`; the installer does not include [modules](#modules).

### Without installation (ZIP)

If the Setup is blocked on a PC, the [same page](https://github.com/dennidalpos/wattly/releases/latest) has `Wattly-<version>-browser.zip`: the same Wattly, without the installer and its window, to use in the browser.
The only program in it is `node.exe`, signed by the OpenJS Foundation; some libraries are not signed. It may meet fewer blocks, but it has not been tried with every antivirus.

1. Extract the whole ZIP into a folder that can stay there, for example in *Documents*, and open **Avvia Wattly** (start). The browser opens at `http://localhost:3000`; the minimized black window is Wattly, and closing it stops Wattly for everyone.
2. **Chiudi Wattly** stops it. **Collegamenti Wattly** creates the *Wattly nel browser* shortcuts on the desktop and in the Start menu and, if you want, the start with Windows; it also removes them.
3. **To update**: *Chiudi Wattly*, delete the folder, extract the new ZIP in the same place and open *Avvia Wattly*. If you move the folder, create the shortcuts again.

The data are those of the installed version, in `%LOCALAPPDATA%\Wattly\data`: you can move from one to the other without copying them, but only one runs at a time and both must have the same version. Turn on the start with Windows in only one of them.

### If Windows or an antivirus blocks Wattly

If it is still blocked, try the version [without installation](#without-installation-zip).

**Check the file first.** Download it only from the [releases page](https://github.com/dennidalpos/wattly/releases/latest), then compare the result of
`Get-FileHash .\Wattly-<version>-Setup.exe` (PowerShell; for the ZIP, its name) with the `.sha256` file next to it. If they differ, delete the file and do not open it.
For another PC copy that same file, even on a USB stick: a Setup built again is a new file that Windows and antivirus programs have never seen.

| Notice | What to do |
|---|---|
| **Windows protected your PC** (SmartScreen) | *More info → Run anyway* |
| **Smart App Control** blocked the app | It allows no exception for a single app: use another PC as the server. From this one work in the browser, with nothing to install |
| **Microsoft Defender** quarantines the file | *Windows Security → Virus & threat protection → Protection history*: restore the file only if the SHA256 matches |
| **Avast, Bitdefender** or another antivirus | Restore the file from quarantine and add an exception only for the Setup and for `%LOCALAPPDATA%\Programs\Wattly` |

Add an exception only if the SHA256 matches, and never for the whole disk or user folder. **Do not turn the antivirus off.**

### The Wattly window

In the installed version, *Wattly* in the Start menu or on the desktop opens Wattly in its own window, on the PC where it runs. Colleagues keep using their browser.

- **The X closes only the window.** Wattly keeps running for colleagues, and its icon stays next to the clock (sometimes behind the small arrow). The first time, a notice says so.
- **The icon**: a click opens the window again; a right click offers *Open*, *Restart* and *Exit* (*Apri*, *Riavvia*, *Esci*). Opening *Wattly* again also brings the window forward.
- **To stop Wattly for everybody**: *Exit* on the icon, or *Close Wattly* in the Start menu. In the first minutes after a start, closing can take up to a minute. After *Exit* you sign in again.
- **In the window**: it asks before closing with unsaved changes. Links to other sites open in your usual browser, and downloads ask where to save. `F5` reloads; `Alt` with the left or right arrow, or the side buttons of the mouse, go back and forward, asking first in the same way. `Ctrl+P` prints,
  `Ctrl` with `+` or `-` changes the size, `F11` fills the screen, `Alt` shows the menu.
- **If Wattly stops or does not start**, a notice says why, with *Try again* and a button that opens the logs.

### From source

1. Requirements: Node.js 24 or later. Microsoft Edge is needed to generate the PDF templates.
2. Download the project (**Code → Download ZIP** on GitHub, or `git clone https://github.com/dennidalpos/wattly.git`) and
   double-click **`avvia_app.bat`** in its folder. On first start, and after every file update, it installs what is needed and builds the app.
   **Updating**: close Wattly first (`Ctrl+C` in its window), then replace the files and run `avvia_app.bat` again. While Wattly is running it stops without changing anything.
3. On the server PC open `http://localhost:3000`; from other PCs `http://<SERVER-IP>:3000` (the address is printed at startup).
   The first time, Windows asks whether to allow Node.js on the private network: confirm.
4. Keep the window it opens: closing it stops Wattly. After the PC restarts, run `avvia_app.bat` again.
   Optional: `scripts/windows/avvio_automatico.ps1` starts Wattly when you sign in to Windows (scheduled task).

### First sign-in

The steps from an empty app to the first contract, for the administrator and the agent, are in the [First start](docs/first-start.md) guide.

A new installation has no initial password: the first page asks you to choose the administrator's (user `admin`), at least 8 characters,
and signs you in. It works only once and only from the PC where Wattly runs, opened as `localhost`, with the PC's name or with one of its addresses; other PCs only show where to do it.
With a proxy or a tunnel to Wattly, choose the password **before** turning it on: the server refuses those that declare themselves, but one that does not would make people outside look like this PC. It must pass on the address asked for (`Host` or `X-Forwarded-Host`): without HTTPS, if it changes it and does not say so, Wattly refuses the sign-in and every change made from the page.
Without a browser, from the same PC: `POST /api/auth/setup` with the JSON `{"password": "…", "confirm": "…"}`.

An installation made with version 1.3.2 or earlier, or a restored backup of one, keeps its password. If that is still the one published at the time (`admin`), you can only
choose a new one or sign out, from any PC; the server refuses everything else.

### Encrypted connection (HTTPS) on the local network

Without a certificate Wattly uses `http://`, so passwords travel unencrypted over the local network. To encrypt them, run
`scripts/windows/crea_certificato_https.ps1` once (it creates `data/https/certificato.pfx`) and restart. The address becomes
`https://<SERVER-IP>:3000`. The browser warns that the certificate is not recognized: install `data/https/certificato.cer` on
the other PCs ("Trusted Root Certification Authorities") to remove the warning. The Wattly window on the server PC accepts it by itself. You can also use your own certificate with the
`HTTPS_PFX` and `HTTPS_PASSPHRASE` variables.
A certificate made with version 1.3.2 or earlier may not be accepted on an address with the IP: run the script again and install the new `certificato.cer` on the other PCs.
In the installed version the certificate goes in `%LOCALAPPDATA%\Wattly\data\https`; run the script like this:

```powershell
powershell -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\Programs\Wattly\scripts\windows\crea_certificato_https.ps1"
```

### Backups and restore

- **Automatic**: every day from the chosen time (13:00 by default) in **Settings → Data → Backups and restore**: self-contained retention-numbered folders (`backup_01_YYYY-MM-DD_HHMMSS` … `backup_NN_…`, up to the configured limit, 14 by default). Each slot preserves the clean `data/` tree (`wattly.db`, `.secret.key`, `uploads/`, `modulistica/`, `templates/`, `portale/`, `moduli/`, `https/`, `backup.json`), reusing unchanged files from the previous slot via NTFS hardlinks (with copy fallback, e.g. on exFAT disks, where every backup takes its full size) so unchanged backups take little disk space. A file shared by several backups is one file on the disk: do not edit the files inside a backup folder. Several PCs can share the same folder: each one numbers and removes only its own backups, and those of another PC are marked in the list; when a PC is no longer used, remove its backups by hand. Legacy Format 1 backups (`db/` + `chiave/` + `file/`) remain fully restorable and follow the retention limit (*Backups to keep*) once Format 2 backups succeed.
  The default folder is `backup/` next to the app (`%LOCALAPPDATA%\Wattly\data_backup` in the installed version). **Choose one on another disk or a synced one**, otherwise a PC failure
  takes the backups with it. It must be a full path outside the data folder. A file that cannot be read is reported, does not stop the others from being copied, and keeps in the new backup the version of the previous one. A backup interrupted halfway, or on a full disk, does not count and does not remove the good ones: an old backup is removed only once the new one is in place. If the installation has
  private folders outside Git (`server/src/private`, `tests/private`, `docs/private`, `documentazione`), they are copied to `privato/<date>` on the days they change.
- **Who can download them**: the *Backups* permission gives access to the whole database, so to the data of all clients: give it only to those who may see them. The backup folder is changed only by the Administrator: the other backup settings also by those with this permission or the settings one.
- **Restore and manage backups from the page**: in **Settings → Data → Backups and restore → Restore a backup**, only for the Administrator and with their password. You can also **manage and delete** existing backup copies from the page (with confirmation, preserving NTFS hardlinks shared by remaining slots). Both the destination backup folder and the folder to search can be picked with the **native Windows folder picker** (*Browse…*, with a server-side folder browser fallback when accessed from another PC on the LAN) or typed by hand; each backup shows how many clients and contracts it holds. Wattly first saves the current data, then restarts with those of the backup and everyone signs in again.
  The previous data stay next to them in `data_prima_del_ripristino_<date>` and are deleted automatically when the Administrator clicks **Got it** on the post-restore notice (any left older than 7 days are also removed automatically at startup, while the safety backup stays in the backup folder); if the backup does not open they come back by themselves. Email notices and automatic portal readings
  wait until the Administrator has read the outcome. A module stays on only if it is on now and has the same files in the backup: the others come back turned off. To go back, restore the backup made just before. The backup folder and the HTTPS certificate stay as they are now.
- **Single-profile backup and restore**: any user can export their own complete profile (`.wattly-profilo`, optional password encryption, never includes the login password hash) from **Settings → Profile → My account**; Administrators can export and restore any profile in **Settings → Data → Backups and restore**. Restoring matches the original user or creates a new one, never silently assigns data to an Administrator and never creates one: a new user gets the role in the file only if it exists here and is not Administrator. **Merge** adds what is missing and leaves what is already there unchanged, so repeating it makes no duplicates; **Replace** removes that user's data first, and the files of the removed clients and mandates go to `_eliminati`. It is all or nothing, and a backup is made first. Administrator's notes about a user are included only when an Administrator exports.
- **Restore without the page**, when Wattly does not open: with Wattly stopped, run `scripts/windows/ripristina_backup.ps1 -Backup "<backup folder>"` (`-Elenco` lists the copies; without a choice it
  uses the latest). The current `data` folder is renamed `data_prima_del_ripristino_<date>`,
  only once the copy is complete, and Wattly deletes it by itself once it is more than 7 days old: the script does not make a safety backup first, so if you still need those data, copy them elsewhere. Unusable database copies are skipped, and the script says so.
  It does what the page does: everyone signs in again, and modules that differ from those on now come back turned off, and it says which. It needs Node.js (the installed version has its own).
  If the restore is interrupted (a power cut, for example), run the same command again: while the `data` folder is missing, Wattly does not start and says so.
  In the installed version, close Wattly from the Start menu and run:

  ```powershell
  powershell -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\Programs\Wattly\scripts\windows\ripristina_backup.ps1" -Backup "$env:LOCALAPPDATA\Wattly\data_backup"
  ```

### Moving to a new version with your data

Data from an earlier version opens in the new one: at the first start Wattly updates the database structure by itself and writes its version to the log.

1. In **Settings → Data → Backups and restore** press *Back up now* and check that it ends without errors.
2. Install the new version: the setup closes Wattly by itself (from source, close it first). On the same PC the data stays where it is: there is nothing to restore.
3. Only on another PC, or on an empty installation: restore the backup from the page, giving its folder, or with the script above before starting. Modules come back turned off there: the Administrator turns them on.
4. Start it and check that all clients and contracts are there.

Before updating data already in use, Wattly saves a copy of the database by itself in `data/copie_aggiornamento`, with the date, time and database version in the name
(`wattly_2027-01-10_090000_v11.db`), and writes to the log where it is. The last 3 are kept. If the copy fails, on a full disk for example, Wattly updates nothing, does not start and says so.
If it is the update itself that fails, the data stays as it was: Wattly does not start and says why and what to do.
The daily backup and the restore script do not use this folder: you still need the backup from step 1, which also includes the documents.

An older version does not open data already moved to a newer one: it stops without touching it and says why, in the window and in the log (`data/logs`); with the automatic start at Windows sign-in, only in the log (from 1.5.0 the installed version shows it in its window too). Versions up to 1.3.2 do not have this check.
**To go back to the earlier version** (what was entered after the update stays only in the database you set aside):

1. Close Wattly.
2. Move `wattly.db` and, if present, `wattly.db-wal` and `wattly.db-shm` out of the `data` folder: left there, they would damage the database you put back.
3. Copy the file you want from `data/copie_aggiornamento` into `data` and rename it `wattly.db`. The documents stay where they are; those deleted after the update
   are in `data/uploads/_eliminati`: to open them from the records that came back, move them by hand to the same folder of `data/uploads`.
4. Put the earlier version back and start it. The new one would update the data again.

### Data of one agent or of everyone

Users who can see all clients (Administrator, back office) start from **only their own data**. From the selector at the top they pick an active agent or **All agents**: lists, totals, search, map, mandates,
earnings and exports follow the choice. With an agent picked, a notice says so: records can be edited, new clients go to that agent, and the activity log keeps the name of whoever wrote. Every sign-in starts from your own data again.
Clients of a deactivated user are visible with *All agents*.

### Expiry notices by email

In **Settings → Company → Email notices**, off until you turn them on. Enter your mailbox (SMTP server, port, encryption, user, password, sender) and send a test.
Each agent then gets at most one email a day, at the address in their user record, with their own clients' supplies and identity documents,
their own mandates and the documents expiring within 120, 60 or 30 days; each expiry is reported once at 120 days, once at 60 and once at 30. Nothing is sent to clients. The messages contain client names and
supply codes. The mailbox password is stored encrypted and must be entered again when the server or the user changes.

The notice period of *Today* and of *To contact again*, also used by the offer expiry filter in *Clients* and by the amber colour of supply expiries, is separate (**Settings → Company**): 120 days on new installations, to get there before the renewal offers;
installations already in use keep the value they had. A supply already renewed by a newer signed contract no longer appears among those to contact again (nor in *Clients* — next expiry and offer expiry filter —, *Expiries* or the email notices); the old contract keeps its status and commissions. On update, the expiries already within 120 days are not all emailed at once: they follow the steps at 60 and 30.

The same page sets after how many days a contract is *stuck*: 3 for a draft, 2 for a signed one, 15 in progress or under verification. Days are counted from the last status change; for contracts already stored at the time of the update, from the signing date or, without one, from their creation.

### Diagnostics

- Server log: `data/logs/server_YYYY-MM-DD.log` (kept for 30 days).
- Wattly window (installed version): `finestra.log` and `avvio.log` in `%LOCALAPPDATA%\Wattly\finestra`.
- Activity log (who saved, deleted or imported what, and the outcome): **Settings → Data → Activity log**. Map searches are not listed. Events are kept for 12 months; an Administrator can choose from 6 to 24, or delete a period. The log can be exported to Excel or CSV with the filters in use.
- At startup the server checks that the database structure matches the expected one and writes the result to the log.

## What it does

| Menu item | Purpose |
|---|---|
| **Today** | Only what needs action: KO contracts (from the portal and entered by hand) and reversals that are only on the portal (a contract counts once, also after a change of agent), contracts stuck before activation (to sign, to upload, in progress or under verification for too many days), status changes, callbacks due today or overdue, supplies (without those put off to a future callback), identity documents, mandates and their documents about to expire. On a new installation it shows the **Getting started**; once the first step is done, one row stays with the next step, and *Show the steps* opens them all. They stay in the user menu; once completed (or hidden) they do not come back, from any PC, until Wattly starts again without data. |
| **Clients** | View, update and add clients. Each record stays on one page with tabs (*Details*, *Supplies*, *Contracts*, *Notes and history*, *Attachments*) showing status indicators and contextual quick actions (*Check rules*, *Fill PDA*, *Attach CTE*, *Single PDF*); linked screens provide breadcrumbs to return where you started. A new client can also be started from a bill. In *List*, **Import** opens *Import clients*, **Export all** saves the archive as Excel or CSV and **PDF form** downloads the blank data collection forms or imports a filled one. *Map* shows the supplies on OpenStreetMap, if it is on. *To complete* gathers everything wrong or missing in the records, in three levels: *To correct* (invalid codes and postcodes, possible duplicates, expired contracts to renew or close), *To complete* (contacts, addresses, POD/PDR, mandate, privacy consent without a signed form, addresses not found on the map) and *Optional*; each item says whether an attachment is missing, a field is missing or a field is wrong. Clients can carry free labels (e.g. *Condominium X*, *Referral*), with suggestions of those already used: they filter the list, can be added to or removed from several clients at once, follow the client to a new agent and can be imported from an *Etichette* column (on new records only). |
| **Contracts** | *List* (**New contract** asks for the client and opens the form in their record, **Export all** saves the archive as Excel or CSV, **Update from file** opens [*Update from file*](#update-from-file)), *Expiries* (supplies with an expiry date, nearest first; already expired at the bottom; with each client's last contact and callback; above them, mandates and documents about to end), *Areas served* (does a supplier sell in a municipality, postcode or REMI?) and *Forms to fill in*: the data collection form and, if a module brings them, the pre-filled PDAs on the same page, with the client staying chosen. With a module that reads a portal, the **Origin** filter separates contracts entered in Wattly from those that came from the portal. |
| **Commissions** | *Summary* (amounts paid, to be invoiced, in progress, lost to a KO and reversed; the same figures split by agency, mandate and supplier, in rows that open: each one is the sum of the rows inside it; with a portal connected, also where the amounts come from, the contracts left out of the totals and the totals counted as on its dashboard), *Plans*, all on one page, with a choice of agency and mandate: *Plans entered by hand* for the mandates without a portal and, with a module that reads a portal, *Plans from the portal*, defaulting to **All suppliers** with a *Supplier* column and per-supplier PDFs, and the plans entered by hand that for this reason do not count. |
| **Documents and CTE** | The offers with the forms, split into *Available* and *History*. |
| **Suppliers and agencies** | *Suppliers* (search always in view, filters behind the *Filters* button; open one for its contacts, documents and rules), *Agencies* (the overall total and the figures of each one and of *Direct suppliers*, which groups the direct mandates; every name opens its own space, with details, commissions and plans, suppliers and rules, documents), *Mandates*. While something is missing, the bar at the top shows what is done and the next step. |
| **Portals** | Only there with a module that reads a portal. *Contracts from the portal* (rows from portals with an active module, matched to an agency and with a linked account; **Agency** column and Agency/Status filters from downloaded states; notice for portals still to complete, **Update from file**; commission totals unchanged) and *Portal sign-ins*. |
| **Settings** | At the bottom of the menu: six pages made of panels that start open and can be collapsed. Everyone sees only what their role allows. *Profile*: your own details, password and preferences. *Company*: organization, field text style (all capitals unless changed) and logo, PDF templates, email notices. *Users*: list (each user has a *Follows own clients* flag kept even when promoted to Administrator), roles and permissions, client handover. *Data*: backups and restore, activity log. [*Modules*](#modules). *About*: version, credits and *References*, that is the rules the app takes into account, with links to the official texts. |

- **Checks on entry**: tax code, VAT number, IBAN, email, phones, postcode, province, dates, SDI, ATECO, POD/PDR and duplicates (also between agents), and in
  contracts status, dates, duration and amounts, are checked on save, and the error appears under the field. Only what changes is checked, so an old record can still be edited.
  Two valid values that contradict each other (tax code and name, town and province, issue and expiry of the document) do not block: they are listed in *To complete*. The same person can have one private and one business record with the same tax code,
  no more. *Import clients* (at `/clienti/importa`) includes a downloadable 3-sheet Excel template (`Dati`, `Istruzioni`, `Esempi`): filling the `Dati` sheet lets you import without manual column mapping, while any other Excel or CSV file is mapped by hand. *Import clients* follows the same rule: the record that already has the POD/PDR comes first, then the type given by
  the row (client type column, VAT number or company form); without a type the row goes to the private record. Values that are not
  recognized (codes, dates, statuses, provinces) are not guessed: the row outcome lists them. A row without codes goes to the record
  with the same name only if there is just one and it has no tax code or VAT number, and the outcome says so. A new record
  with the same name as another one, or the same words in another order, is created with a possible duplicate warning. By hand, a
  POD/PDR already in another record can be added only by confirming a change of holder. An email or phone number already written for another client
  does not block: the record says so under the field, naming only the clients you can see.
- **Users, roles and permissions**: each user has a role and a personal record with tax profile and way of working (commercial agent, business finder, door-to-door representative, employee or internal staff). New contracts and PDAs are blocked only when the identity details are missing: role type, first name, last name, tax code and, for companies, the company name. Any other missing detail (such as VAT number, IBAN, REA or SCIA) only shows a warning with the list. Existing users get 30 days from upgrade for the blocking details (the data collection form and edits to existing contracts stay allowed); the Administrator can grant an override. Legal threshold warnings never block, can be dismissed individually and restored from **Settings → Profile → Preferences**. Normative source links show descriptive labels instead of generic repeated links. Wattly checks only the format of the fields and does not replace your accountant. Each role has its own permissions. A role without permissions sees only
  its own clients. Only an Administrator changes roles; others manage only users and roles without permissions they lack, and set a new
  password for another user only if they see all clients. New password, deactivation and deletion are in the *More actions* (⋯) menu next to *Record*. One's own password is changed only from *Cambia password*, with the current one. A user with registered earnings or statements can only be deactivated, and a mandate with contracts or statements is set as ceased: accounting data is never lost. In the user list only those who manage users see contacts, tax code, IBAN and notes. Agent codes belong to mandates, not to users.
- **Client handover**: shown to those with the permission to reassign clients (Backoffice included), the only ones who can change a client's agent;
  those who do not see all clients hand over only their own portfolio. With the mandates, their quarterly statements and portal connections move too, but not the username and password (registered earnings stay with whoever collected them): the new
  agent signs in with their own in *My sign-ins*. While one of those portals is updating, the handover with the mandates is refused.
- **Deleting**: everything you enter can be deleted, always after a confirmation: clients from their record (*More actions*), contracts from their edit panel, history notes, supplies,
  attachments, mandates, agencies, portals, users and suppliers. A supplier with contracts or mandates (even just a commission level written in a mandate), or named in a client's consent, or a user with clients, cannot be deleted while they are
  linked: merge the supplier into another one (*More actions*), hand the clients over to another agent. Those who see only their own clients delete only their own.
- **A supplier**: its page, in *Suppliers and agencies → Suppliers*, keeps contacts, logo, documents and rules together. *Edit rules* sets what *Rules check*, in the contract form, checks: allowed clients and
  operations, excluded regions, provinces and postcodes, age, payment, contacts. An empty item blocks nothing.
  *Rules of*, at the top, chooses the level: the **supplier** (its official rules, empty until you write them), an **agency** (the rules its module brings, plus your changes) or the
  **other mandates** (direct ones and agencies without a module, by hand). Each level keeps only what differs from the one above and has its own sources and zones; every item says where it
  comes from, and *Remove the change* goes back to the level below. With no rules at any level the check says so, and never that the contract is fine. The list can be filtered by agency. If someone else changed the same rules in the meantime, saving stops with a notice and the page shows the new ones.
- **Documents of mandates, agencies and suppliers**: the paperclip of each mandate, the *Documents* tab of each agency and the *Documents* box of each supplier keep appointment letters, price
  lists and conditions. With an expiry date they appear in *Today*, in *Expiries* and in the email notices, like the end of the mandate.
  The documents of a mandate are visible only to its agent and to those who manage all mandates.
- **Official list of sellers (three layers)**: *Suppliers* is organized into two full-width tabs, *My suppliers* and *Official list* (no hidden menu). The official ARERA electricity and gas catalog is fully browsable with `50 / 100 / 200` pagination, commodity/status/new filters, and single or bulk import carrying full official details (legal name, VAT number, website that prefills logo lookup, registered office, customer contacts and eligibility). It downloads from arera.it only on demand, via manual file upload, or with the optional scheduled refresh (`Off` by default, `Every 7 days`, or `Every 30 days`), sending no data. Suppliers can be marked inactive (*Not traded*, hidden from new-contract/mandate pickers while keeping history) and offer a direct *Configure relationship* action (direct or through an agency). Integrated modules attach VAT-first without taking ownership of user/ARERA suppliers: official updates never overwrite modules, agencies or mandates, and instead surface divergences with 1-click *Apply from ARERA* and fingerprint-based mute notices that reopen automatically if the source changes again. On demand the list also shows each seller's active offers (electricity, gas and dual) with website and phone, from the Portale Offerte open data, with a *With active offers* filter: about 40 MB from ilportaleofferte.it, only when you press the button.
- **VAT number on VIES**: *Check on VIES* asks the European Commission whether the VAT number is active and whose it is. It runs only when you press the button and sends
  only the number. VIES lists only VAT numbers enabled for trade with other countries: one that is missing may still be valid.
- **Supplies**: the pencil next to a POD/PDR changes its code, distributor (Italian electricity/gas dropdown with a manual entry option), address, consumption, power, meter and land registry data. A supply is
  either at the client's own address or at its own complete one, and that is the address printed on forms. Electricity and gas cannot be swapped.
  For electricity, the line with the extra data for the forms also shows the committed power.
- **Consumption read from a bill**: it is proposed only if it covers about a year. In the first months some bills call "annual" the
  consumption since the supply started: the field then stays empty, to be filled in by hand.
  When the bill splits consumption by time band, the total is proposed.
- **Names and price types on import**: a row with only the name that creates a record with a name already in use, also with its words in another order, gives a warning, never a block.
  Hybrid and fixed/variable prices are saved as *Mixed*; a price type that is not recognised is listed in the outcome and kept in the notes.
- **Businesses on import**: the owner's tax code in a business row also fills in the legal representative, with the name when the file gives it
  or when it can be read in the company name. "(P.IVA)" is left out of the company name. For sole traders without a business tax code, forms print the owner's.
  The landline goes to the company phone shown in the record.
- **Photos and scans**: "New client from a bill" also reads photos (JPG, PNG, HEIC, BMP, WEBP, turned ones too) and scanned PDFs. They are read
  on your PC, with no online service, in up to a minute. Only the first 4 pages of a scanned PDF are read; the page shows the progress, and the reading stops if you choose another file or leave. A HEIC photo is shown next to the data as a converted copy, which is not saved. Some digits may be wrong: always check the data against the document.
  If the document belongs to a client you already have, you can attach it to their record. Upload the file first: reading it proposes the **document type** when it recognises a bill or an identity card, otherwise you choose it from the dropdown before saving (with optional free text for the filename). The file is archived under the standard name (`STANDARD_PREFIX[ - optional text].ext`).
- **Technical data read from a bill**: voltage, phases, hourly price option and gas use category (C1, C2, C3…) are proposed only when the
  bill states them in full. "BT" without the volts, or a gas use cut short, is left for you to choose.
- **Separate profiles and attachments next to the data**: client lists and records separate **Private**, **Condominium** and **Business** profiles (with matching fields and editable PDF v3 templates, including a dedicated Condominium form). The identity document sits next to its fields, administrator appointment next to a condominium, bills next to each supply, and the signed contract next to each contract. Before uploading an attachment, users must **choose the document type from a dropdown** with **optional free text** after the standard prefix (`STANDARD_PREFIX - optional text.ext`), live filename preview and automatic numbering for multi-uploads/collisions. *All attachments* also offers *Rename / Reclassify* for existing files (without automatically renaming already stored files). Both upload and *Rename / Reclassify* accept optional **issue and expiry dates**, shown in *All attachments* and carried into *Copy data for the portal* and prefilled forms. HEIC photos from an iPhone are shown too: the preview is a converted copy, the original file does not change. An attachment can be deleted there or from the attachments tab, after a confirmation:
  the file moves to `data/uploads/_eliminati`, from where it can be recovered by hand. Wattly never empties that folder: to erase a file for good, delete it there. Data that only some supplier forms ask for, such as the residence of a company's legal
  representative, is under *Other details*; that residence is also on the company data collection form.
- **Reversals and withdrawals**: withdrawn, cancelled and terminated states (*ripensamento*, *recesso*, *annullato*, *annullamento*, *cessato*, *disdetto*) count as KO, never among incoming amounts. A reversed commission (*storno*, also «Pagato - stornato») is a figure of its own, with amount and date: Wattly records it when a paid contract becomes KO, and it can be corrected or removed in the contract edit panel. Only the part taken back counts: with €70 paid and €30 reversed, €40 stay among the paid amounts, also in *Contracts* and in the exports; with no amount, the whole paid commission is reversed. In an electricity and gas contract read from the portal each supply counts by itself: with electricity reversed, gas stays paid. In a status file, the amount of a reversed row is the part taken back. A status it does not recognise counts as in progress, and *Commissions* says so.
- **Withdrawal period**: each contract records a *type of contact* (with plain-language options stating the withdrawal period, an info tooltip ⓘ, and a contextual hint below the field), and Wattly shows until when a private client can withdraw (*ripensamento*): 14 days from signing after a visit the client requested or at a distance, 30 after a visit
  they did not request, no period at an office or shop, nor for companies and condominiums. If the type of contact is missing, 30 days apply, *to be confirmed*. If the last day is a Saturday, a Sunday or an Italian national public holiday (local patron days do not count), the period moves to the next working day. Nothing is shown for drafts, KO contracts and contracts without a signing date.
  A *request for early performance* does not remove the right. New contracts start from what the client record says; the supplier form (PDA) and the data collection form of a contract use the contract's values. When a filled form is imported—or a PDF is generated with *Update the client record* (without a contract)—onto a client whose contact type or early performance differ, Wattly shows both values: without a choice the client record stays as it is. Each contract also records when the offer summary sheet (*Scheda sintetica*, given before the contract is concluded) and the copy of the signed contract (due to a domestic client) were handed over: the obligation is the seller's, Wattly only records it, and the sheet can be attached under its own type, also from the contract's *Contract* column.
- **Commissions without a portal**: agreed amounts are entered in *Commissions → Plans*, under *Plans entered by hand*, by supplier and, if needed, by offer, level, client type, supply and
  period. The Agency column is hidden at first: add it from *Columns*. New contracts with no expected commission take the most specific valid amount. The agent's **commission level** (e.g. 4.5) is set in
  the mandate, for all suppliers or one by one, with its start date: the level in force on the signing date counts, and changing it does not
  touch contracts already entered. An amount without a level applies to all. *Copy from another mandate* copies the amounts of a plan.
  These amounts are for following contracts: Wattly does not work out withholding tax, Enasarco contributions or taxes, and prepares no documents for the tax return.
- **Commissions → Earnings register**: proposals from paid commissions, entries grouped by collection date, attachments, quarterly principal statement comparison with explaining contracts (a second statement for the same mandate and quarter asks before replacing the saved one), and a four-sheet Italian Excel export for the accountant (no tax or contribution calculation; Wattly does not replace your accountant). In the comparison, KO contracts are listed with their amount but do not count in the expected total. Enasarco caps and minimums are only a reference, with the year they belong to until the new ones are added. Amounts can also be typed the Italian way, as in `1.250,50`; one that cannot be read is refused.
- **Rule checks**: an identity document is valid through its expiry date; for companies and condominiums the representative's document counts.
  When a supplier asks for a recent bill, the date is read from the PDFs attached to the supply: one that is too old gives a warning, never
  a block. With photos, scans or dates that cannot be found, the check asks you to look at it yourself.
  The rules and zones of the chosen mandate's agency apply; without a mandate, those of the only agency (or direct mandate) through which the agent sells the supplier, otherwise
  the supplier's own, with a notice if something differs for that agent.
- **Tables**: rows show **progressive numbering (`#`)** on both desktop tables and mobile cards (as well as supply cards). Click the headers to sort; **Columns** chooses what to show (in *Expiries* the status is hidden at first). **Export this view**, beside it, saves the filtered rows with the columns you see as Excel or CSV. On a phone, rows become cards. Every row has a **selection box** (not in *Credits* and the commission *Summary*): a bar shows how many rows are chosen, with **Export selected** (Excel or CSV) and **Cancel selection**, plus actions for that list: *Clients* copy contact details or delete (with confirmation); *Contracts → Expiries* link or unlink the chosen contracts from a mandate; client *Attachments* and *Documents and CTE* delete; *Clients → To complete* mark as fine or put back in the list. Chosen rows that a filter or a reload removes drop out of the selection.

**Missing data and authoritative validations**: clients, supplies, contracts, PDAs and data collection forms can be saved incomplete. Wattly first lists what is missing and asks for
confirmation; the client record keeps pointing it out. Every validated field shows its state (**green check** when valid, **red cross** and highlighted border/background when invalid, the word *Required* when it is missing), with a summary banner at the top of the client record and a badge on *Other details* when it contains errors. Offline authoritative checks cover **IBAN** with Italian **ABI CIN** and MOD-97, **tax code** real calendar dates / **Belfiore** / birthplace coherence, **CAP ↔ Province** across all 107 Italian provinces, **Municipality ↔ Province ISTAT** (`POST /api/utils/validate-places`), **POD** ARERA distributor prefix, **PDR** (14 digits, non-`0000`), **REMI**, gas profile, **REA**, **ATECO**, **SDI**, **PEC** (excluding consumer email domains), document format and expiry (including chamber-of-commerce extract > 6 months), and on-demand **VIES** check. Wrong codes and duplicate clients stay blocked, Private/Business/Condominium validations are enforced consistently, and mandatory consents are highlighted. A contract always needs a client and a supplier; *New contract* and *Edit* use the same form: supply and operation, mandate with supplier and offer (a CTE from the archive filtered by supplier or a PDF from the PC, with a copy saved on the contract), rules check, signing and status; commissions, delivered documents and penalties open when needed. In the client details, **Save** appears only when there are changes to save.
With a direct debit on somebody else's account, the client record, in-app form, fillable PDF v3 templates and PDAs carry the full *different bank account holder* fields (details, address, ID document and optional co-holder, plus a dedicated attachment type).

**CTEs, PDAs and forms**: attachments always open inside Wattly in a **dedicated resizable modal viewer** powered locally by `pdfjs-dist` (offline worker) for PDFs and images (including HEIC photos, PDAs, CTEs, commission plans and blank PDF templates), and with file details plus open/download actions for non-previewable formats. The mouse **wheel scrolls** the page and **`Ctrl` + wheel zooms**, alongside attachment navigation (previous/next), PDF pagination, zoom presets, 90° rotation, drag-to-pan for images, copy, save, print, maximize/restore and original web link. Pre-filled PDAs and CTEs can be edited directly in preview (AcroForm fields including overlay PDAs, clickable pseudo-checkboxes, flat-PDF annotations and opaque *Cover & rewrite* boxes; on a rotated page they stay where and in the direction you see them) to save back to Wattly or download the modified copy (*Download edited*). PDF previews have a selectable native text layer, and **Read text** runs **100% local offline OCR** (Windows OCR on Windows with automatic Tesseract fallback) with selectable word overlay and 1-click quick-copy chips for tax code, VAT, POD, PDR, IBAN, contacts and dates; **Dock side** (*Affianca*) keeps the preview open beside the form without blocking it (from 768 px up: on a phone there is no room for both), and `Esc` closes it only when no other window is open in front. Closing a PDF with unsaved edits, moving to another file or docking it asks first. Previews, the PDF composer and *New client from bill* include a built-in **Screenshot** button that captures on top of open dialogs; in the annotation editor *Hide data* (*Oscura dati*) covers the area with a solid color, so nothing underneath can be read. From a client's attachments or a contract, **Create single PDF** merges PDFs and images in a large dialog with crisp selectable preview sizes (*Medium*, *Large*, *Very large*), lazy thumbnails, button/drag-and-drop reordering, 90° page rotation, bulk include/exclude/invert, per-page removal (an attachment with every page removed is left out) and a full-resolution page inspector, saving to the client record and/or exporting. CTEs can be attached manually or from downloaded supplier forms and follow the same lifecycle as PDAs (`CTE_PRECOMPILATA` → download for signature → `CTE_FIRMATA`), keeping historical snapshot copies per contract. Pending-signature attachments (`PDA_PRECOMPILATA`, `CTE_PRECOMPILATA`, `MODULO_UNIVERSALE_PDF`) show a *To sign* badge and an **Import signed** action (plus automatic replacement when uploading a signed copy on the same contract): the replaced unsigned draft leaves the active list and stays recoverable on disk in `data/uploads/_eliminati`. Excel and Word files are download only. Each supplier shows its **logo**: the portal connector's
one if there is one, otherwise the one you picked from the supplier's website (*Get from website*, on the supplier's page), otherwise the one you uploaded.
Remove the automatic one to use your own. Without a logo the initials are shown. Logos belong to their owners: they stay in your installation's data
and are never part of this repository.

**Available and History**: in *Documents and CTE* only the documents you can use stay under *Available*. A CTE past its expiry date and a document withdrawn by the supplier move to the *History* by themselves, with the reason: they can be opened and downloaded, but no longer chosen elsewhere. Nothing is deleted, and a document published again becomes available by itself.
A pre-filled PDA is based on a document of the supplier. If that document has changed or was withdrawn, the PDA cannot be chosen or filled in until its template is updated: *Forms to fill in* says which ones and why.
If the document the sales zones come from was withdrawn, Wattly still uses those zones and the supplier's page shows *Municipalities and REMI codes to check again*.

**To complete**: the menu shows how many things are wrong. There is one row per client with everything to fix; each problem opens the right tab of the client. *Accept as is* takes that problem off the list, and it comes back if
the value changes and is still wrong. The client record shows the same notice. Past supplies read from a bill are not asked for a mandate or signature date.
A new contract saved without a signature date stays without one and is listed here.
A ticked privacy consent is listed here until the attachments include a *Signed contract* or a *Signed privacy form*, uploaded in the client details next to the consents. The data collection form is not enough, because it may be unsigned. The saved consent is not changed.
Each item has its type, which is also a filter: *Wrong field* (with the value entered), *Missing field*, *Missing attachment* and *To check* (duplicates, expired contracts, addresses not found on the map). When several items in a row for a client share the same type, only the first one shows it. Missing **mandatory attachments** also fail validation **only where required**: copy of the identity document (when document data is filled or active contracts exist), *Chamber-of-commerce extract* (Business only), *Administrator appointment* (Condominiums with an administrator only), *Signed privacy* / *Signed contract* (when privacy consent is ticked), *Third-party bank holder ID* (different account holder with SDD), *Residence permit* (when entered or non-EU citizenship), *Delegation / property title* (when a delegate signs), *Supply bill* (when coded and not first activation only; also satisfied by a client-level bill of the matching electricity/gas type), and *Signed contract* of each contract (except drafts, KO, replaced or closed ones and past supplies read from a bill).

**Addresses**: while you type a street, addresses already in Wattly are suggested; **Search** or Enter asks OpenStreetMap, and the result you pick fills in everything.
If it is not found, type it by hand. There is no search at every letter because OpenStreetMap's rules forbid it.

**Map**: it opens on all the points; the icon beside an address also shows it on a map ([Leaflet](https://leafletjs.com), © OpenStreetMap contributors). Only the address is sent to OpenStreetMap,
never the client's name or code fields (a name after a comma in the street field is left out, but it is better not to write any), and the position found is saved. The **quick update** looks up new addresses and inexact ones older than 30 days; the **full update** checks them all again. Both run, one per second, only after you confirm.
Colours tell private clients from businesses and condominiums; a full marker is the house number, a light one the street only, an empty one the town only; the number says how many addresses share the point. If a supply has no address of its own, the point's box says it is the client's home or registered office address. House numbers are found only where OpenStreetMap has them.
*Move the marker* places a point by hand, and no search changes it afterwards. Addresses not found exactly are listed in *To complete*. Map images come from OpenStreetMap too. Switch it all off in **Settings → Company**.

**Consent before offering**: if a private client has no marketing consent, *Call* and the *Offer* and *Expiry reminder* messages by WhatsApp or Telegram first show a warning, which you can pass: for electricity and gas Italian law restricts offers to consumers by phone or message (art. 51, paragraph 8-bis, Consumer Code). On the client record, under *Signed consents*, you note the date, source and (if needed) supplier of the consent; removing the consent keeps these details on the record, but they no longer count.

**Contacting clients**: *Call*, *WhatsApp* and *Email* are icons on the client record, the client list, *Today* and *Expiries*; *Telegram* is chosen in the message window, opened from *WhatsApp*. Without a mobile number, *Call* uses the landline or company phone; *WhatsApp* and *Telegram* need a mobile. Searches also find a client by landline, company or representative's number, with or without spaces and the +39 prefix; at least six digits are needed. The message
(offer, expiry reminder, missing documents or free text) opens already written and can be edited; files are downloaded and attached by hand.
An edited text is not replaced without asking, and the panel asks before closing unless it was copied with *Copy text*. Wattly never sends anything by itself; afterwards it asks whether to record the contact in the history, and it asks again before closing on something you wrote but did not save. A contact has an outcome (*No answer*, *To call back*, *Interested*, *Not interested*) and, if needed, the day to call back: until then the client is not among those to contact again in *Today*, except for supplies already expired, and on that day they appear in *Callbacks*, where you mark them as done. Each client has one open callback: a new one replaces it, and *Notes and history* lists them.

**Several mandates and portals**: with at least two sources a selector appears at the top: all, an agency, *Direct suppliers*, a portal without an agency, or
*Without a mandate*. It filters Today, contracts, *Commissions*, forms and the contracts export, and is remembered. Clients are always all visible, and *Suppliers and agencies → Agencies* always shows everything. The entries add up to the total. If two agencies use the same portal, rows not linked to a contract, downloaded documents and plans go to the first active agency; the other rows follow the mandate of their contract.

## Portal sync

This needs a [module](#modules) with a **connector** for that kind of portal: the public project does not include one. Without a connector,
Wattly works with data entered by hand or imported from Excel/CSV.

With a connector, each agent enters their portal credentials in **Portals → Portal sign-ins**. They are checked immediately and,
if the agent agrees, saved **encrypted** (AES-256-GCM, key in `data/.secret.key` or in the `APP_SECRET` variable). Each sync uses an
isolated session and downloads contracts with their status history, commission plans (energy only: telephony and entertainment plans are not downloaded, and those already downloaded are no longer shown; if the portal lists no suppliers or the session expires, the plans already downloaded stay) and forms. It **only reads**: it never submits
contracts or changes anything on the portal. Sign-ins with a verification code (2FA) are not supported.
If a portal is moved to a different site, the saved passwords are deleted: each agent checks the new address and enters their own again.

How the portal rows are read:

- *Not paid*, *never paid* and *unpaid* states (as the portal writes them in Italian) count as in progress, not as paid; rows that are only a direct debit (*Pay* or *RID*) follow the same rule in every list and total.
- A KO reason written by hand stays: the one from the portal is shown in the outcome.
- A contract deleted in Wattly does not come back with the next update: its row stays in *Contracts from the portal*. If the whole client is deleted it can come back, as the confirmation says.
- Telephony, SDD and services stay only in *Contracts from the portal*, without creating contracts.
- If the file of one page is missing, the portal shows *Updated with warnings* and the error says which one; the rest is updated. A new row with the code of a contract of that page waits for the first complete update: it may be the same one with its POD/PDR corrected.
- If a client passes to another agent, the row of the previous agent stays in their history but no longer changes the contract. In the totals of those who see all clients the contract counts once, with the row of the agent who follows it today (in an electricity and gas contract, for each of the two). *Contracts from the portal* also lists the other rows, those of the previous agent and those with a code since replaced: they carry the label *Not counted* with the reason, are gathered in the *Not counted* group and are left out of the group numbers, which so equal those of *Today*; the filter by status lists only the rows that count. The previous agent keeps seeing their own row in their commissions, even if the contract is later reversed for the new agent, but cannot open the client. It is therefore better to move the client in Wattly first: if the new agent's portal is read before that, its row has no contract until that agent's first reading after the move. If it is not a reversal and it alone matches only one contract of the other agent, those who see all clients find it *To check* and the general totals follow the rule in the next point; otherwise it is added too.
- If the new agent has the same supply with another code, after a change of agent it may be the same contract: the row stays *To check* in *Contracts from the portal* and nothing is created. *It is the same contract* links it to the one already on file, which keeps its code; *It is another contract* has it created at the next update. Until you answer, its amount is not added to that of the contract shown in the general totals; if that contract is KO, reversed or has no amount, the row counts. With dates more than 60 days apart it is always another contract.
- If a column is missing from the file, the value already saved stays; an empty cell empties it. Without the state column no state changes; without a column that identifies the row (code, date, name, type, supplier, POD/PDR) the file is refused.

In *My sign-ins* each portal shows its status, last and next update, an always-visible **activity console** (live progress or the last run log, with *Copy log*), and has its own **Update now** button, which reads contracts, plans and also CTEs and documents. Documents no longer published move to the *History*; if a folder cannot be read, its documents stay where they are. If the agent saved the password, the
portal also updates by itself once a day, from the time chosen for that portal in *Settings → Modules* (06:00 by default); if the server is off at that time,
the update starts as soon as it is back on.

**Where a portal comes from**: only from a module that is on, with its name and address; if the module does not bring them, you write them in its card. Portals are not created by hand.

**Other portals and CRMs**: write their address in *Website* of the agency, and open it in the browser. Wattly saves no password and reads no data, so statuses and commissions are entered by hand or [from a file](#update-from-file).

The page paths and forms sections of a portal (*Settings → Modules*, in the module's card) are optional: an empty field uses the connector's value, *All sections of the forms* downloads all of them.

### Update from file

*Contracts → Update from file* (available from both *List* and *Contracts from the portal*) reads the Excel or CSV downloaded manually from any portal when the module is missing or not working.

1. Choose where the file comes from, an agency or the direct suppliers, then the file. If a module that is on reads that portal's file, it does so as always.
2. Map the columns: at least the contract code or the POD/PDR is needed, plus one value to update (status, outcome or KO reason, commission, payment date, activation date).
3. Match each status written in the file with a contract status, or *Do not change the status*. Columns and statuses are remembered for that agency or for the direct suppliers, for all users: next time only the new ones have to be chosen.
4. **Simulate** shows what would change, **Update the contracts** saves.

When the file is not read by a module:

- No client, supply or contract is created. A row without a certain contract is listed with the reason, and changes nothing.
- The contract is looked up by code, otherwise by POD/PDR; among several contracts or several rows of the same supply the signature date decides. A contract found only by POD/PDR and signed more than 60 days from the date in the file is not taken as the same one.
- Several rows with the same code for one contract: the one with the contract's signature date applies, otherwise the first. Several rows with nothing to tell them apart and different data: none.
- A contract that is a draft, active, expired, replaced or closed keeps its status, and the page says so; amounts and dates are updated.
- Empty cells and columns that are not mapped delete nothing; a KO reason written by hand stays, and a KO row without an outcome does not shorten the one on record. The contract code is added only if missing.
- If the activation date changes, the calculated expiry follows it; one written by hand stays, and a later activation date is not saved.
- Each changed contract gets one line in its history with the file name. Loading the same file twice with the same choices changes nothing the second time.
- In *Summary* and *Agencies* the most recent figure counts, and no contract is counted twice. With the module that reads the portal turned off, contracts the portal does not list count too; a contract updated from a file (status, commission or payment date) after the last reading of the portal counts with the figures of the file, until the next reading. The comparison with the portal's own dashboard only ever uses what was read from the portal.

## Modules

Everything specific to one agency, supplier or portal stays out of the public project, in **modules**. A module can bring suppliers with their rules, PDA
templates, hints for reading bills, a check of the sales zones and the connector of a portal. Without modules the supplier catalog starts empty.

**Install or update**: copy the module's folder into `data/moduli` (`%LOCALAPPDATA%\Wattly\data\moduli` in the installed version), then open **Settings → Modules**, turn it on
and restart Wattly. The page shows the exact folder, what each module brings and, if one cannot be used, why. A new module is always off; one that is
already on stays on when its folder is replaced. Only those who can manage the settings see the page. Alternatively an Administrator imports a file made with *Export*, see below.
**A module is a program that runs on this PC and can read and change all data: use only modules from people you trust.**

- **Several modules** work together. A module's rules and zones apply to the agencies linked to its portal; until one is linked they apply to everyone, and when the first agency is linked any manual rules written on a supplier are preserved as overrides on that agency. If two bring the same supplier, each agency follows its own. If two read
  the same kind of portal or have a PDA with the same id, the one turned on later stays out.
- **Rules**: what you change by hand stays when the module is updated; the other items follow the new version. A supplier you added by hand takes the module's rules only if you never wrote any. The supplier's page shows the items that differ from the
  module and takes them back to its value one at a time. A supplier you deleted does not come back.
- **Turned off**: its portal and its suppliers, with their rules, CTEs and PDA templates, are not shown and cannot be changed; its bill hints, zone check and portal updates stop. The data stay saved and come back when it is turned on again. Clients, contracts and commissions are always shown, with whatever was entered by hand.
- **Export** (Administrators only): one `.wattly-modulo` file with the module's program and, as you choose, its rules and suppliers with their logos, CTEs and documents, portal settings and plans, contracts read from the portal and your own portal sign-in, never your colleagues'. A password encrypts the whole file, and is required to include your sign-in: if it is lost, the file cannot be opened. Without one, whoever has the file can read it.
- **Import module** (Administrators only, with their own password): reads a `.wattly-modulo` file, checks all of it and shows what will come in before writing. For items that differ you keep yours or take those in the file; rows, plans and portal sign-ins go to the agents you choose (never silently assigned to the Administrator). Imported documents and plan PDFs are placed directly in the clean canonical folder structure, and any legacy `importati_<hash>` folders from older versions are reorganized automatically at startup. Each portal row finds its contract by code, otherwise by the same supply and the same day; if doubt remains, the row comes in without a contract. It never creates agencies, users, clients or contracts. It makes a backup first; if something goes wrong, or Wattly closes halfway, everything stays as it was. A new module stays off. Wattly checks that the file is intact, not who wrote it.
- **Delete** (Administrators only, with their own password), on a module that is off, after a restart: removes the program and its data, that is portals with everyone's sign-ins, contracts read and plans, CTEs and documents, suppliers with their rules and zones. It first shows the amounts and the commission totals that change, and makes a backup. Clients, contracts with their amounts, agencies and mandates stay; a supplier in use stays and becomes yours. PDA templates named by another module, even one that is off, stay too. To put everything back you need a file from **Export** made beforehand.
- **A broken module** does not stop Wattly: it is left out, with the reason. One that closes the program or takes more than 10 seconds to load is turned off.
- **If Wattly stops soon after starting** (it closes by itself, or no longer answers and you have to end it), at the next start it turns off one module: the one that closed it, if it can tell, otherwise the
  last one turned on among those that have not yet worked for two minutes. Modules that already worked in the same version go off only if it happens twice in a row. Closing Wattly normally, even right after opening it, turns nothing off.
- **Real files only**: a folder that is a link to another one, or contains links, cannot be used, because backups would not save it.
- `WATTLY_NO_PRIVATE=1` leaves them all out, without changing what is on.

How to write one: [CONTRIBUTING.md](CONTRIBUTING.md#modules) and the guide downloadable directly from **Settings → Modules** ([docs/guida-moduli-personalizzabili.md](docs/guida-moduli-personalizzabili.md)).

Monthly realignment when suppliers change forms, offers or rules: [docs/riallineamento-mensile.md](docs/riallineamento-mensile.md) (Italian).

An installation can also keep the sources of its own modules in `server/src/private/`, private checks in `tests/private/` and notes in `docs/private/`, all excluded from Git and from the build: Wattly loads only the ready modules in `data/moduli`. `npm run verifica` also runs the steps listed in
`tests/private/steps.mjs`, if it exists. `npm run lint` skips the private folders: add a step there that runs Oxlint on them with `--no-ignore`.

## Data

Everything the app uses is in `data/` (excluded from Git), or in `%LOCALAPPDATA%\Wattly\data` in the installed version:

- `wattly.db`: SQLite database;
- `uploads/`: client documents;
- `modulistica/`: archive of the principals' CTEs and forms;
- `portale/`: files downloaded from the portals;
- `templates/`: PDF templates;
- `.secret.key`: encryption key for the portal passwords. **Include it in your backups**: without it, agents must enter their portal
  password again;
- `moduli/`: the installed [modules](#modules);
- `logs/` (server log), `https/` (certificate, if enabled) and `copie_aggiornamento/` (the database before the last 3 updates).

## Commands

- `npm run prepara`: installs dependencies and rebuilds only if something changed, the version included (`avvia_app.bat` already does this).
- `npm run aggiorna`: rebuilds everything. Close Wattly first: both commands stop if its port is in use. `npm run build` stops too: to build a copy while Wattly runs from another folder, set another port (`PORT=3001`).
- `npm run start`: starts the built server on `0.0.0.0:3000` (change with `PORT` and `HOST`).
- `npm run verifica`: **all checks**: lint, types, rules and translations, sign-in and isolation, PDF round trip, new client from a bill,
  security and backups, email notices (with a fake mail server), import, statuses from a file, modules, entry checks, clients and contracts after a change, commission plans, start from the source code and of the installed version, screens opened in a real browser (Edge or Chrome, without a window). Run `npm install` once and `npm run build` first. They use only temporary folders with made-up data and take
  ten to thirty minutes, depending on the PC and how busy it is. `VERIFICA_PARALLELE=1` runs them one at a time.
- `npm run lint`: code check with Oxlint only; any warning makes it fail.
- `npm run test:sicurezza`, `npm run test:import`, `npm run test:interfaccia`: single checks. The interface one can be split into processes that run together: `SOLO_GRUPPI='Colori|Forniture'` picks the groups by their full name (a regular expression: `'Colori|Moduli.*'`; a partial name silently runs nothing), `UI_PORTA` gives each process its own port (the next one is used too). Give each process different groups: some use fixed ports.
- `npm run demo`: opens the app on made-up data at `http://localhost:3100`, in a temporary folder deleted when you close it.
- `npm run schermate`: retakes the README screenshots on the same made-up data, in QHD (2560×1440) with each page fully in view.
- `npm run build-pdf`: regenerates the PDF templates of the data collection form with the header saved in the app. Rarely needed:
  at startup Wattly recognises templates made by an earlier version and rebuilds them by itself.
- `npm run setup`: builds the Windows installer and the ZIP without installation from the last commit, in `setup/` (not in Git). It needs Inno Setup 7.1; details in [CONTRIBUTING.md](CONTRIBUTING.md).

## For developers

- **Structure**: `server/` (Express API and SQLite database), `web/` (React interface), `shared/` (common code), `tests/` (end-to-end
  checks), `scripts/` (setup and Windows scripts), `desktop/` (window of the installed version, from 1.5.0), `installer/` (Windows setup). See [CONTRIBUTING.md](CONTRIBUTING.md).
- **The server runs compiled** (`server/dist`): after a code change close Wattly, run `npm run prepara` and start it again.
- **Data access**: CRUD screens use Drizzle (`server/src/db/schema.ts`); reports, bulk imports and transactions use direct SQL. Every
  query on clients, contracts and attachments goes through the checks in `middleware/auth.ts`. Text searched by the user goes through `LIKE_TEXT` and `likeContains` (`db/like.ts`), so `%` and `_` stand for themselves;
  writes that must succeed together go in `inTransaction` (`db/connection.ts`), which cannot be nested or wait: inside it use `runNow` to write and `rowsNow` to read.
  Typed amounts are read with `toAmount` (`shared/src/amount.ts`), in the server and in the interface.
- **Users and roles**: `canHandleRole` in `server/src/routes/users.ts` decides who can manage a user or assign a role: any new action on users goes through it. The interface hides the buttons, but it is the server that refuses.
- **First password**: until it is chosen, the hash is replaced by a text no password can produce (`SETUP_PENDING` in `server/src/db/init.ts`); `middleware/this-pc.ts` decides who is on this PC (tests in `server/test/this-pc.test.ts` and `tests/first_setup_e2e.mjs`).
- **Sessions**: the token is only in the cookie, the `sessions` table holds its hash (`tokenHash` in `middleware/auth.ts`): a copy of the database does not let anyone in as someone else.
- **Database**: the initial schema is in `db/schema-sql.ts`. Every later change is a new numbered version in `db/versions.ts`, also
  described in `schema.ts` (a test compares the two). People update with their own data: a migration keeps all of it, and a published
  version never changes. The rules are in [CONTRIBUTING.md](CONTRIBUTING.md#database-changes).
- **To complete**: the rules are in `shared/src/issues.ts` and `missing-data.ts`, without texts (tested in `server/test/issues.test.ts`); the texts are in `web/src/lib/issues.ts`. A new code that is not an empty field goes in `KIND`,
  which decides its type: `issueKind` treats any code it does not find there as *Missing field*. Attachments are read by `server/src/services/clients/issues.ts`: callers that run the rules without that data get no attachment items.
- **Other checks on save**: contracts in `services/contracts/contract-checks.ts`, agencies and suppliers in `services/suppliers/company-checks.ts`, supplier rules with the list in `shared/src/supplier-rule-fields.ts`. As for clients, only what is new or
  changed is checked, so historical data stays editable. The server accepts the statuses and operations in `shared/src/contract-values.ts`: a new status also goes in `web/src/components/records/StatusBadge.tsx`, with its text. VIES (`services/clients/vies.ts`) is called only from the *Check on VIES* button, with the number alone.
- **Affiliations** (*Agencies* and *Direct suppliers* on screen): a supplier's rules and zones per agency or for *Direct suppliers* are in `affiliation_supplier_rules` (only the items that differ from the level below) and in `territorial_rules` (`agency_id`, `direct`). Below them are the rules of the module of the agency's portal (`supplier_module_rules`; its zones have a `module_id`) and those written on the supplier (`suppliers.rules_json`), which a module never changes. Only `server/src/services/suppliers/affiliations.ts` decides which apply (tested in `server/test/affiliations.test.ts`). The selector and the *Agencies* page use the same keys (`a:<id>`, `diretti`): only `server/src/services/clients/data-scope.ts` decides where a row comes from, and `affiliationFigures` in `commissions.ts` works out the totals (tested in `server/test/data-scope.test.ts`).
- **Identity checks and authoritative places**: every save of clients and supplies goes through `server/src/services/clients/client-identity.ts`; errors carry `field`. `POST /api/utils/validate-places` checks municipalities, provinces and Belfiore codes offline (ISTAT / foreign states).
- **Standard attachment naming**: `shared/src/media-naming.ts` defines the 21 categories (including `NOMINA_AMMINISTRATORE`), optional free-text sanitization, `STANDARD_PREFIX[ - optional text].ext` formatting and per-client deduplication (tested in `tests/validation_docs_e2e.mjs`).
- **Folders**: server services are grouped by area in `server/src/services` (`clients`, `contracts`, `suppliers`, `portals`, `documents` for reading documents,
  `files` for files on disk, `system`); components in `web/src/components` (`ui` for the basic ones, then `layout`, `address`, `files`, `records`, `steps`, `suppliers`).
- **Modules and plugins**: `server/src/plugins/index.ts` caches derived views (`connectorOf`, `readableAdapters`, `pdaTemplates`, `modulePatterns`, `billHints`) with automatic invalidation when `activeModules` changes and deduplicates `checkZones` results using persistent sets; `server/src/plugins/loader.ts` caches `programVersion()`; `routes/modules.ts` and `module-remove.ts` reuse a single scan via `knownModules(prefetched)`; `module-apply.ts` avoids N+1 supplier queries and hoists prepared SQLite statements during `.wattly-modulo` imports (tested in `server/test/module-optimizations.test.ts`).
- **Commissions**: totals are worked out only in `server/src/services/contracts/commissions.ts`, used by *Summary* and *Agencies*: portal rows,
  contracts of mandates without a portal (or of a portal that no active module reads) and contracts without a mandate that have a typed amount;
  a contract changed from a file after its portal rows were read replaces them. Do not add up amounts from the `contracts` table: portal rows without a contract (such as
  direct debits) would be missing.
- **Email notices**: `server/src/services/system/reminders.ts`; expiries already reported are in the `deadline_notices` table. The encrypted mailbox password
  never goes back to the interface and is dropped when server, port, encryption or user change.
- **Automatic portal updates**: the rule is in each portal's `config_json.schedule`; `server/src/services/portals/portal-schedule.ts` (`dueAccounts`)
  decides which accounts to update and when; `portal-scheduler.ts` asks it at intervals and starts the connector of each portal.
- **Second copy of the data** (tests on real data): before starting it, turn off backups, portal sync (`auto_sync` to 0 in `portal_accounts`) and email notices in its database and empty the
  backup folder, or it will write to the real ones.
- **Uploads and downloads**: every `multer(...)` needs `defParamCharset: 'utf8'`, or accented file names are garbled. `res.download` on an
  absolute path needs `{ dotfiles: 'allow' }`, because Express 5 refuses paths with a folder starting with a dot.
- **Lint**: Oxlint with type-aware rules (`.oxlintrc.json`), plus TypeScript errors for unused code. An intended exception is written on its line with the reason
  (`// eslint-disable-line rule -- why`); a promise left alone on purpose is marked with `void`.
- **Data loading**: a page that cannot load its data shows `LoadError` with the retry button, never an endless wait or the previous results.
- **Texts**: interface texts and server messages are written in Italian. In the interface use `tr('…', { name })` (`web/src/i18n`),
  which fills the `{{name}}` placeholders.
- **Interface**: use the shared components in `web/src/components/ui` (buttons, fields, search boxes, tabs, figure cards) instead of
  hand-made ones. Every window and side panel is built on `Dialog.tsx` (native `<dialog>`). The main colours (`brand`, `muted`, `line`,
  `field`, `page`, `head`) are defined once in `web/src/index.css`. A box is a `Card` (or `cardClass`) with a `CardHeader`; the figures at the top of a page are a `StatRow`. One `primary` button per view; red and amber only for what needs attention. Menu, tabs, titles, search, routes and start page all come from one list, `web/src/lib/site-map.tsx`: add a new page there and to `PAGES` in `tests/helpers.mjs`; `server/test/site-map.test.ts` checks that every link leads to an address in the list. The title is the menu entry and its pages are tabs (`TabHub`), the same on a PC and on a phone. The count and buttons of a page go next to the title with `HubHeader`. Fixed messages are a `Notice`, the filters of a list a `FilterBar`, rare or deleting actions are entries of a `Menu` (`MenuItem`). Box headers have no icons. A text link outside a sentence has `tap-link`: at least 24 px to click without a taller row. Explanations go in
  `InfoTip`, the ⓘ next to the title or label; errors, warnings and limits stay visible. A collapsible section (`<details>`) with fields inside a form opens with `onInvalidCapture`, as in `pages/mandates/supplier-forms.tsx`: otherwise an invalid value in a closed section blocks the save without a word. Do not define a component inside a page component: its fields would lose focus at
  every letter. Forms use `useUnsavedChanges` or `useFormSnapshot`; an action that throws away what was typed while staying on the page asks first with `useConfirmLeave(key)`. They show a server error under the `field` it names, with `fieldErrorOf` and the `error` of `Field`; tables use
  `useDataTable` + `DataTable`, and their `persistKey` must not change. In the phone cards, a column whose value explains itself takes `card` (`aside`, `inline` or `line`) and loses its visible label. The supplier of a contract is a `SupplierCell`, a choice among a few options uses `choiceClass`, the keyboard outline is `focus-ring` or `focus-ring-inset`. Minimum text size is 12 px (`text-xs`).
- **Step bars**: `StepBar` shows numbered steps and the next one in a highlighted box. The client's next step is worked out in
  `shared/src/client-journey.ts` (tested in `server/test/journey.test.ts`) and drives the client detail status indicators in `web/src/pages/clients/ClientDetailPage.tsx`. New and edit forms open in a
  `SidePanel` with `usePanelClose`, not elsewhere on the page.
- **Menu**: items and groups are in `web/src/App.tsx` (`daily`, `groups`), and the `Ctrl+K` search reads them from there. Page addresses stay the same when an item changes name or group (`to` in `HubTab`).
  A page that reads filters from its address takes `linkFilters` in `HubTab`, so a link with filters applies even when the page is already open; when the page itself changes them it passes `state: OWN_FILTERS`.
- **Saving and downloads**: download files with `useDownload`, which reports a failure. After a save, reload the list outside the `try` of the save: a failed reload must not look like a failed save.
  A list that reloads while the user types ignores the answer of an older search: `useLatest` (`web/src/lib/useLatest.ts`), or a `stale` flag in the `useEffect`. What is saved with a delay registers with `onBeforeLogout` (`web/src/lib/before-logout.ts`), so signing out does not lose it.
- **Files on the server**: check permissions before writing to disk (for attachments `clientId` is sent before the files) and remove the file if the save is refused. Send a stored file with
  `sendStoredFile` (`services/files/stored-files.ts`), which answers with an error if the file cannot be read. Dates written in a form go through `dayOrNull` (`services/documents/form-dates.ts`).
- **Dates**: get a day (today, an expiry) with `localDay` or `localDayOf` from `shared/src/local-day.ts`, never with `toISOString()`, which is UTC and still gives yesterday after midnight. To show the day of a saved moment (`createdAt`) use `fmtDayOf`.
- **Getting started**: the rules are in `shared/src/first-steps.ts` (tested in `server/test/first-steps.test.ts`), the texts in `web/src/components/steps/FirstSteps.tsx`. They guide, they never block. Completion is saved in the database: setup for the whole installation, the first contract for each user. They start again with a new database, or when suppliers and organization name are both missing (setup), or mandates and clients (user).
- **List of sellers**: `server/src/services/suppliers/supplier-catalog.ts` downloads only from `https://www.arera.it`, follows no redirects, has a size limit, and writes only to `supplier_catalog`. Tests use made-up files, without the network (`server/test/supplier-catalog.test.ts`). Active offers are read by `portal-offers.ts`, only from `https://www.ilportaleofferte.it` with the same precautions, as a stream; it writes only to `supplier_offers` (`server/test/portal-offers.test.ts`).
- **Export this view**: `web/src/components/ui/TableExport.tsx`, beside `ColumnPicker`, reads the cells as they are shown; a new list needs nothing else (`only` limits it to chosen rows).
- **Row selection**: `useDataTable` keeps `selected`; `DataTable` shows the boxes and the selection bar unless `selectable={false}`. A page that passes its own `selection` (Contracts → List) keeps it. Page actions go in `bulkActions={(rows, clear) => …}`; `web/src/lib/bulk.ts` (`runEach`) runs one call per row and reports the ones that failed.
- **Field text style**: `server/src/db/text-case.ts` lists the fields that follow the `textCase` setting (including `penalties_notes`); add new record fields there. At startup it fixes rows written differently, after a copy of the database, then temporary triggers enforce the choice on every write. Manual timeline and contact entries and manually entered or edited offers, outcomes and KO reasons are formatted on save by their endpoints; texts imported from portals and suppliers and automatic system messages stay untouched. In the pages, forms carry the `campi-scritti` class (`come-scritto` leaves a field out).
- **Look options**: the `ui.*` keys (`theme`, `accent`, `text`, `density`, `width`, `zebra`, `reduceMotion`) become `data-*` attributes of `<html>` in `ui-prefs.ts` (and in `public/theme-boot.js`); the colors and accent scales are in `web/src/theme-prefs.css`. A new accent needs its `--wl-*` scale there and a `data-accent` block. Saved choices of removed themes and colors are read as the nearest current one (`web/src/lib/look-legacy.ts`).
- **Addresses and map**: every request to OpenStreetMap goes through the queue in `server/src/services/clients/geocoding.ts`, one per second at most and never at every letter. Address fields use `AddressSearch`.
  `publicStreet` removes names from the street, only in the request: saved positions keep the key of `placeOf`, which must not change.
  Tests use a fake service (`WATTLY_GEOCODER_URL`), never the real one. The same goes for VIES (`WATTLY_VIES_URL`).
- **Scrolling boxes and appearance**: `DataTable` sits in a scrolling box when the user prefers it (`scroll={false}` for tables of a few
  rows); other long lists go in `ScrollBox`. `web/src/lib/ui-prefs.ts` (keys `ui.*`) sets theme, accent, text size, density and page width (`data-width`) as
  attributes of `<html>` (on sign-out `clearLook` keeps only the accent and sets the dark theme for the sign-in page); theme colours live in `web/src/theme-prefs.css` (dark: Tailwind scales are reversed, solid fills stay dark; only the colours in use, add a new one there). `web/src/components/layout/IdleDimmer.tsx` renders the visual-only idle overlay and wakes on `wattly:pc-activity`, dispatched from `desktop/finestra.mjs` via `powerMonitor.getSystemIdleTime()`; with `ui.idleLock` it locks the session (`sessions.locked_at`, `requireAuth` answers 423, `web/src/lib/session-lock.ts` and `LockView.tsx`). Sign-in scenes are in `login-scenes.ts` and `PowerGrid.tsx`. Long tasks go through `work()` in `server/src/services/system/jobs.ts`, so they continue without the page that started them (`useJobRunner`, `JobsMenu.tsx`); they live in memory and a restart loses them.
  Use Tailwind colour classes and `brand`, `muted`… rather than hand-written colour values, so every theme applies.
- **Canonical import folders & profile backups**: `server/src/services/files/folder-cleanup.ts` defines canonical paths (`modulistica/<supplier_slug>/<folder_path>/…`, `portale/<portal_slug>/<user_id>/provvigioni/…`) and runs `normalizeImportedFolders()` at startup. `server/src/services/system/profile-file.ts` defines and exports `.wattly-profilo` files (same container as `module-file.ts`), and `profile-restore.ts` restores them.
- **Agent profile, rules and earnings register**: `shared/src/agent-profile.ts` holds the four agent figures, required fields and format helpers; `server/src/services/system/agent-rules.ts` evaluates the 30-day grace period, profile gate, single-mandate check and non-blocking threshold warnings; `server/src/services/contracts/earnings.ts` manages `earnings_entries`, `commission_statements`, attachments under `uploads/compensi/<userId>/` (covered by backups, restore and `.wattly-profilo`) and the 4-sheet Italian ExcelJS export. Enasarco caps and minimums: one row per year in `ENASARCO_THRESHOLDS`, from an official source only.
- **Attachment files and rows**: code that writes a file and then its row uses `rowOrDrop` (`server/src/services/files/stored-files.ts`), which removes the file if the database rejects the row.
- **Rotated PDF pages**: the calculations are in `shared/src/pdf-rotation.ts`, used by the preview and by `services/documents/pdf-ops.ts`; an annotation stores in `rotation` how far the view was turned (tested in `server/test/pdf-rotation.test.ts` and `pdf-ops.test.ts`).
- **Stored codes and clipboard**: show statuses, operations and mandates with `statusLabel`, `operationLabel` and `channelLabel`
  (`web/src/components/records/StatusBadge.tsx`), never the raw code. Copy text with `copyText` (`web/src/lib/clipboard.ts`): over `http://`
  on the local network the browser has no clipboard API.
- **Data collection form (PDF)**: `server/src/pdf/scheda-to-client.ts` goes from the form to the record, `scheda-prefill.ts` the other way. Texts with characters beyond ASCII and accented letters (`’`, `€`…) are written in UTF-16
  (`shared/src/pdf-filler.ts`), because PDF readers do not use Windows-1252. A gas use without a box on the form is kept as it was on save.
- **Supplier forms (PDA)**: templates come from modules; the shared parts are in `server/src/pda/`. A template (`pda-types.ts`) fills the
  fields of the PDF (`acroform`) or writes at coordinates (`overlay`). Choices already selected in the blank PDF go in `clearFields`; `fit`
  shrinks text that does not fit its field. Tick a box only when the datum is in the client record.
- **Generic texts**: no agency or supplier names in interface texts. Every screen must also work on an empty installation: to try one,
  start the server with `APP_DATA_DIR` on a temporary folder and a `PORT` other than 3000. On the first start
  the PDF templates are generated with Edge in the background (about 20 seconds); the rest of the app works right away.

## License

[MIT](LICENSE).
