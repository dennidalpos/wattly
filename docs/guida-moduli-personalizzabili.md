# Guida alla creazione di moduli personalizzabili per Wattly

Wattly è progettato per funzionare anche vuoto, senza dati o connettori specifici. Tutto ciò che riguarda una singola agenzia (fornitori, regole di vendibilità, zone, modelli PDA e connettore del portale) può essere confezionato in un **modulo esterno** (`.wattly-modulo` o cartella dentro `<cartella-dati>/moduli/<id>/`).

> [!IMPORTANT]
> Un modulo è codice JavaScript/TypeScript che gira **dentro il processo del server Wattly**, con accesso completo al database e alle cartelle dati. Installa e accendi solo moduli di cui ti fidi.

---

## 1. Struttura di un modulo

Ogni modulo vive in una propria cartella il cui nome coincide con l'`id` dichiarato in `modulo.json` (solo lettere minuscole, cifre e trattini, es. `mia-agenzia`).

```text
mia-agenzia/
  modulo.json            # Metadati obbligatori (id, name, version, wattly, description)
  index.js               # Punto di ingresso ES module (export default plugin)
  suppliers-seed.js      # Opzionale: elenco fornitori e regole
  territorial-check.js   # Opzionale: controllo zone e codici REMI
  pda/                   # Opzionale: template PDA (AcroForm o sovrimpressione)
  portal/                # Opzionale: connettore del portale mandante
```

### `modulo.json`

```json
{
  "id": "mia-agenzia",
  "name": "Mia Agenzia",
  "version": "1.0.0",
  "wattly": "1.6.0",
  "description": "Fornitori, regole, PDA e connettore del portale dell'agenzia."
}
```

- `id`: uguale al nome della cartella. Non va cambiato dopo la prima distribuzione.
- `version`: numero di versione semantico (`1.0.0`, `1.1.0`, …). Per aggiornare un modulo, aumenta sempre la versione.
- `wattly`: versione minima richiesta di Wattly.

---

## 2. Importare API da Wattly

All'interno del modulo puoi importare le funzioni pubbliche esposte dal server tramite il nome di pacchetto **`wattly`** (risolto automaticamente dal caricatore di Wattly):

```ts
import {
  // Database e cartelle
  DATA_DIR, MODULISTICA_DIR, PORTAL_FILES_DIR, inTransaction, sqlite,
  // Helper comuni per PDA
  fornCodici, not, offertaUnica, titolo, titoloUnico, uso, usoGas,
  // Validatori e formati condivisi
  cleanCompanyName, hasCompanyForm, normIt, ownerFromBusinessName,
  validateCF, validateIBAN, validatePDR, validatePIVA, validatePOD,
  findComuneByName, getComuniList, localDay, localDayOf, isPayRow, portalGroup,
  // Clienti, documenti, fornitori e mandati
  sameAddress, computeOfferStatus, zoneCondition, ensurePortalMandate,
  portalLogoIsOld, saveSupplierLogo, wantsPortalLogo,
  // Portali, segreti e permessi
  getAccount, getPortal, lastRun, listPortals, loginSite,
  decryptSecret, permissionsOfRole, LOGO_DATA_URL_RE, LOGO_MAX_BYTES,
  // Librerie ed errori
  ExcelJS, HttpError
} from 'wattly';
```

Non importare percorsi interni del server fuori da `'wattly'`.

---

## 3. Le sei parti del modulo (`WattlyModule`)

L'export predefinito di `index.js` è un oggetto con sei proprietà, **tutte facoltative**:

```ts
import type { WattlyModule } from 'wattly';

const plugin: WattlyModule = {
  suppliers: [...],        // 1. Fornitori e regole di vendibilità
  pdaTemplates: [...],     // 2. Modelli PDF PDA da precompilare
  territorial: { check },  // 3. Controllo zone / comuni / CAP / REMI
  portal: { ... },         // 4. Connettore del portale (login, pratiche, piani, modulistica)
  supplierPatterns: [...], // 5. Regex extra per riconoscere il fornitore in bolletta
  billHints: { ... }       // 6. Indizi extra (distributori, P.IVA, domini email) per leggere le bollette
};

export default plugin;
```

### 3.1 `suppliers` — Fornitori e gerarchia delle regole a 3 livelli

Le regole di un fornitore seguono una gerarchia chiara:

1. **Livello Fornitore** (`suppliers.rules_json`): regole ufficiali scritte a mano dall'utente.
2. **Livello Modulo / Agenzia** (`supplier_module_rules`): regole portate dal modulo del portale dell'agenzia (un modulo non sovrascrive mai `suppliers.rules_json`).
3. **Eccezioni manuali** (`affiliation_supplier_rules`): personalizzazioni per singola agenzia o mandato diretto.

```ts
suppliers: [
  {
    slug: 'fornitore-esempio',
    name: 'Fornitore Esempio',
    rules: {
      sources: [
        { file: 'Vademecum_Fornitore.pdf', docDate: '2026-01-15', readAt: '2026-02-01' }
      ],
      allowedProfiles: ['PRIVATE', 'BUSINESS', 'CONDOMINIUM'],
      allowedOperations: ['SWITCH', 'VOLTURA', 'SUBENTRO', 'PRIMA_ATTIVAZIONE', 'RINNOVO'],
      requireRidFor: ['BUSINESS'],
      allowDelegation: 'OVER80_PARENTAL_1ST',
      excludedRegions: ['CAMPANIA'],
      maxAgeYears: 80,
      maxBillAgeMonths: 4,
      requireBillForAll: true,
      requireEmailForAll: true,
      requirePecForBusiness: true,
      billingFrequency: 'Bimestrale',
      qcSupplierNumbers: ['02 0000 0000'],
      confirmationMethod: 'Link email + OTP SMS entro 48h.',
      borderlineNotes: ['Nota operativa per casi particolari.']
    }
  }
]
```

> [!TIP]
> Eliminando il modulo, le regole effettive restano alle agenzie collegate come modifiche manuali; reinstallando il modulo tornano a seguirlo automaticamente.

### 3.2 `pdaTemplates` — Modelli PDA precompilabili

Ogni modello PDA mappa i dati della scheda cliente (`PdaData`) su un PDF archiviato in `<cartella-dati>/templates/pda/<file>`.

Eliminando un modulo si tolgono i PDF il cui nome contiene lo `slug` di un suo fornitore eliminato, tranne quelli nominati dal programma di un altro modulo, anche spento: scrivere quindi `file` per intero nel codice, non composto da variabili.

Supporta due modalità:
- **`acroform`**: compila campi PDF nativi (`acroText`, `acroCheck`).
- **`overlay`**: sovrimpressione a coordinate PDF fisse in punti (`text`, `mark`, con supporto a `cellPitch` per caselle a pettine, `pageCopies` e `pageOffsetsX`).

```ts
import type { PdaTemplate } from 'wattly';

export const esempioResidenziale: PdaTemplate = {
  id: 'esempio-residenziale',
  supplierSlug: 'fornitore-esempio',
  supplierLabel: 'Fornitore Esempio',
  label: 'Fornitore Esempio – Modulo Domestico',
  segment: 'privati', // 'privati' | 'business'
  commodities: ['LUCE', 'GAS'],
  mode: 'acroform',
  singleSupplyAddress: true,
  file: 'esempio-residenziale.pdf',
  sourceFileName: 'PDA_ESEMPIO_DOMESTICO.pdf',
  previewPages: [1],
  notes: ['Eventuali campi da completare a mano prima della firma.'],
  fields: [
    { kind: 'acroText', name: 'NomeCognome', value: 'nomeCognome' },
    { kind: 'acroText', name: 'CodiceFiscale', value: 'cf', combCells: 16 },
    { kind: 'acroText', name: 'POD', value: 'pod' },
    { kind: 'acroText', name: 'PDR', value: 'pdr' },
    { kind: 'acroText', name: 'IBAN', value: (d) => (d.pagamentoSdd ? d.iban : '') },
    { kind: 'acroCheck', name: 'SDD', when: 'pagamentoSdd' }
  ]
};
```

Principali gruppi di chiavi disponibili in `PdaData`:
- **Generali**: `oggi`, `oggiOra`, `agenteNome`, `agenteCodice`, `agenzia`, `isBusiness`, `isCondominio`, `vulnerabile`
- **Persona fisica**: `nome`, `cognome`, `nomeCognome`, `cognomeNome`, `intestatario`, `cf`, `sesso`, `nascitaData`, `nascitaComune`, `nascitaProv`, `docTipo`, `docNumero`, `docEmessoDa`, `docRilascio`, `docScadenza`
- **Azienda / Condominio**: `ragioneSociale`, `piva`, `cfAzienda`, `formaGiuridica`, `sdi`, `ateco`, `settoreMerceologico`, `rea`, `telAziendale`, `condominioConAmm`, `studioAmmNome`, `studioAmmPiva`, `studioAmmContatti`, `numUnitaImmobiliari`, `rappNomeCognome`, `rappNome`, `rappCognome`, `rappCf`, `rappCellulare`, `rappDoc*`, `rappRes*`
- **Contatti e indirizzi**: `email`, `cellulare`, `telefono`, `pec`, `resVia`, `resCivico`, `resCap`, `resComune`, `resProv`, `resIndirizzo`, `resIndirizzoCompleto`, `fattDiversa`, `fatt*`
- **Pagamento / SEPA**: `pagamentoSdd`, `pagamentoBollettino`, `iban`, `ibanPaese`, `ibanCheck`, `ibanCin`, `ibanAbi`, `ibanCab`, `ibanConto`, `sepaNome`, `sepaCf`, `sepaRelazione`, `sepaVia`, `sepaCivico`, `sepaIndirizzo`, `sepaCap`, `sepaComune`, `sepaProv`, `sepaDoc*`, `sepaCointNome`, `sepaCointCf`, `bollettaWeb`
- **Luce**: `haLuce`, `pod`, `luceVia`, `luceCivico`, `luceCap`, `luceComune`, `luceProv`, `luceConsumo`, `lucePotenza`, `lucePotDisp`, `luceTensioneV`, `luceFornitore`, `luceDistributore`, `luceMercatoLibero`, `luceMercatoTutela`, `luceResidente`, `luceUso`, `offertaLuce`, `cteLuce`
- **Gas**: `haGas`, `pdr`, `gasVia`, `gasCivico`, `gasCap`, `gasComune`, `gasProv`, `gasConsumo`, `gasFornitore`, `gasDistributore`, `gasRemi`, `gasMatricola`, `gasClasseContatore`, `gasCodiceUso`, `gasUsoRisc`, `gasUsoCottura`, `gasUsoAcqua`, `gasUsoCottAcqua`, `gasUsoTec`, `offertaGas`, `cteGas`
- **Fornitura unica** (se `singleSupplyAddress: true`): `fornVia`, `fornCivico`, `fornCap`, `fornComune`, `fornProv`, `fornIndirizzoCompleto`
- **Consensi**: `consMarketing`, `consProfilazione`, `consTerzi`, `rinunciaRipensamento`

> [!NOTE]
> Se ricalibri un template su un nuovo PDF ufficiale del fornitore, cambia anche il nome file in `file` così Wattly può rilevare correttamente le versioni superate.

### 3.3 `territorial` — Controllo zone di vendita

Quando inserisci o aggiorni zone in `territorial_rules`, valorizza sempre `module_id` con l'`id` del modulo e sostituisci solo le righe del tuo modulo (con `agency_id IS NULL` e `direct = 0`). In questo modo le zone di altri moduli o agenzie non vengono toccate.

La funzione `check(params)` riceve `{ supplierSlug, commodity, comune, provincia, cap, remiCode, affiliation }` e restituisce:

```ts
{
  status: 'OK' | 'WARNING' | 'BLOCKED' | 'NOT_APPLICABLE',
  blockers: [],
  warnings: [],
  info: [],
  matches: []
}
```

Se più moduli controllano lo stesso fornitore, Wattly applica il risultato più severo.

### 3.4 `portal` — Connettore del portale mandante

```ts
portal: {
  adapter: 'portale-mia-agenzia', // univoco tra moduli attivi
  site: { name: 'Portale Mia Agenzia', url: 'https://portale.example.com' },
  async testLogin(portal, username, password) {
    return { ok: true, code: 'OK', displayName: 'Agente Esempio' };
  },
  startSync(userId, portalId, opts) {
    // Avvia la sincronizzazione in background e ritorna subito un PortalSyncJob
    return { status: 'running', trigger: opts?.trigger ?? 'manuale', startedAt: new Date().toISOString(), finishedAt: null, currentStep: 'login', log: [], result: null };
  },
  getJob(userId, portalId) {
    return activeJobs.get(`${portalId}:${userId}`);
  }
}
```

> [!WARNING]
> Al termine di ogni sincronizzazione (**anche in caso di errore**), aggiorna sempre `last_sync_at` nella tabella `portal_accounts`. In caso contrario lo scheduler automatico ripeterà il tentativo ogni 10 minuti.

Metodi facoltativi del connettore:
- `importContractsFile(portalId, userId, file, source)`: importa manualmente uno stato pratiche da Excel/CSV.
- `hiddenPlans(entries)`: indica quali righe di piano provvigionale scaricate nascondere senza cancellarle dal database.

### 3.5 `supplierPatterns` e `billHints` — Lettura bollette

- `supplierPatterns`: array di `{ name: string; re: RegExp }` (con flag `g`) per migliorare il riconoscimento del fornitore uscente.
- `billHints`: oggetto opzionale con distributori, partite IVA e domini email usati dall'estrattore bollette.

---

## 4. Ciclo di vita e prova in locale

1. **Test isolato** — Non provare mai un modulo in sviluppo sui dati reali:
   - Crea una cartella temporanea (es. `C:\temp\wattly-test`) e copia il modulo in `moduli\mia-agenzia\`.
   - Avvia Wattly con `APP_DATA_DIR=C:\temp\wattly-test` e una porta libera (es. `PORT=3300`).
2. **Accensione** — Apri **Impostazioni → Moduli**, verifica il modulo, premi **Accendi**, conferma e riavvia Wattly.
3. **Esportazione** — Da **Impostazioni → Moduli → Esporta** genera il pacchetto `.wattly-modulo`:
   - Per la distribuzione a una nuova installazione, esporta solo **programma** (e, se servono, **regole** e **documenti**).
   - Non includere **pratiche** né **accesso** nei pacchetti di consegna.
4. **Controllo sicurezza** — Prima di distribuire o salvare in un repository condiviso, assicurati che il codice non contenga credenziali, dati di clienti reali o materiali coperti da copyright di terzi.
