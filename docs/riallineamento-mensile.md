# Riallineamento mensile di moduli e app

Ogni mese possono cambiare le PDA, le CTE e le regole dei fornitori e delle agenzie. Questa procedura riporta in pari moduli e app. Vale per qualunque modulo di agenzia: qui non vanno scritti dati di clienti, codici, numeri dei fornitori o materiale ricevuto da loro.

**Restano fuori da Git:** sorgenti e compilati dei moduli (`server/src/private/`), regole dei fornitori e inventari (`docs/private/`), test con materiale privato (`tests/private/`), Setup (`setup/`), dati dell'app.

## Prima di cominciare

- Lavorare su una **copia** della cartella dati, mai su quella in uso. La cartella si sceglie con `APP_DATA_DIR`.
- Sulla stessa copia aprire **un solo processo alla volta**: più avvii insieme fanno credere a Wattly che un modulo abbia causato un blocco, e lo spegne.
- Se Wattly è acceso, compilare con un'altra porta (`PORT=3999`).

## 1. Raccogliere le novità

1. Aggiornare dal portale la modulistica: PDA, CTE, vademecum, elenchi di zone.
2. Segnare che cosa è cambiato: file nuovi, sostituiti o tolti. Wattly segnala una PDA diversa da quella su cui è stato misurato il modello.
3. Aggiornare le pratiche dal portale.

## 2. Salvare l'inventario di PDA e CTE

Ogni mese si salva l'analisi completa di tutti i documenti e la si confronta con quella del mese prima. Serve il server compilato (`npm run build:server`). Lo strumento legge soltanto, quindi può lavorare anche sulla cartella dati in uso:

```powershell
node scripts/inventario-moduli.mjs "$env:LOCALAPPDATA\Wattly\data" docs/private/inventario/AAAA-MM docs/private/inventario/MESE-PRIMA/inventario.json
```

Nella cartella del mese scrive:

| File | Contenuto |
|---|---|
| `inventario.json` | per ogni documento: impronta, testo, scadenza e ogni punto in cui si può scrivere, con posizione, etichetta e argomento |
| `SINTESI.md` | tabella di confronto tra i modelli, dettaglio di ogni PDA, elenco delle CTE e degli altri moduli da compilare |
| `DIFFERENZE.md` | documenti nuovi, tolti e cambiati; punti aggiunti, tolti o spostati; righe di prezzo cambiate; differenze in ciò che scrive Wattly |

**Che cosa offre ogni modulo.** Per ogni PDA la sintesi dice, argomento per argomento, quanti punti offre il modulo, quali dati ci scrive Wattly e che cosa resta a mano. Argomenti: firma, privacy e consensi, ripensamento, IBAN e addebito, pagamento e bolletta, offerta, luce, gas, immobile e catasto, documento, contatti, azienda, indirizzo, cliente, agente, tipo di richiesta, data e luogo.

**Pagine fatte di sola immagine.** Lo strumento le elenca in fondo alla sintesi, ma non le legge. Vanno guardate a mano e trascritte in `docs/private/inventario/a-vista.json`, poi si rilancia il comando. La chiave è lo SHA-256 del PDF: se il file cambia, la lettura non vale più e la pagina torna nell'elenco.

```json
{ "<sha256 del PDF>": { "file": "PDA di esempio", "free": [[1, "Firma", "Firma del cliente"]], "lines": ["Quota fissa 100 €/anno"] } }
```

- `free`: pagina, argomento e descrizione dei punti che Wattly **non** riempie (quelli che riempie li conosce già dal modello).
- `lines`: per le CTE, codice offerta, prezzi, quote fisse, validità.

**Come usarlo.** Partire da `DIFFERENZE.md`:

- punto nuovo → decidere se collegarlo a un dato della scheda o lasciarlo a mano, scrivendolo nelle note del modello;
- punto spostato → rimisurare le coordinate;
- punto tolto → togliere il campo dal modello;
- prezzo o scadenza cambiati → aggiornare offerte e regole.

Il riconoscimento è automatico e può sbagliare un'etichetta o contare una casella in più: i numeri servono per il confronto, la conferma si fa sul PDF. Le cartelle dei mesi passati non si cancellano. Non essendo in Git, esistono solo su questo PC.

## 3. Ricostruire le regole

Per ogni fornitore rileggere il vademecum e confrontarlo con le regole del modulo (`suppliers-seed.ts`):

- profili e operazioni ammessi;
- pagamento;
- documenti e loro età massima;
- limiti di età, consumo e zona;
- deleghe;
- numeri e modalità di conferma;
- casi particolari (codice fiscale con altri usi, partita IVA con uso domestico).

Attenzioni:

- Leggere i PDF **anche a vista**: sotto una correzione può restare il testo vecchio, che l'estrazione riporta come valido.
- Se due documenti si contraddicono, non scegliere: scriverlo nelle note della regola e chiedere al fornitore.
- Aggiornare `sources` con la data del documento e quella di lettura.
- Dal portale controllare stati nuovi, righe senza pratica e importi pagati diversi dal piano provvigioni.
- La voce «offerta» del portale può essere una categoria di provvigione: in quel caso non va stampata sulle PDA.

Aggiornare poi la tabella di sintesi in `docs/private/`.

## 4. Controllare le PDA

1. Compilare **ogni** modello con schede esistenti, private e aziendali, e leggere avvisi e campi mancanti.
2. Compilarlo di nuovo con una scheda **piena di dati inventati** (recapito diverso, conto corrente, documento, consensi misti, nomi lunghi): le schede vere hanno spesso campi vuoti che nascondono gli errori.
3. Trasformare in immagine tutte le pagine compilate e guardarle una per una.

| Che cosa guardare | Errore tipico |
|---|---|
| Caselle e cerchi | X fuori dal riquadro |
| Caselle a pettine | lettere che scivolano verso destra |
| Righe strette | testo tagliato o sopra l'etichetta |
| Campi vuoti | dato presente in scheda ma non collegato |
| Nomi dei campi del PDF | nome che non corrisponde a ciò che è stampato |
| Ordine | «Cognome e Nome» scritto al contrario |
| Consensi | sì e no provati tutti e due |

Ciò che deve decidere il cliente (tipo di richiesta, consensi non presenti in scheda, firme) resta vuoto ed è scritto nelle note del modello. Se si sposta un campo, aggiornare le coordinate anche nei test.

## 5. Compilare e provare

Aumentare la versione in `modulo.json`, poi:

```powershell
$env:PORT = '3999'; npm run build
```

```powershell
node server/src/private/compila.mjs
```

Controlli, tutti da superare:

```powershell
npm run lint
```

```powershell
npm --prefix server run typecheck
```

```powershell
npm --prefix server run test:unit
```

```powershell
npm run controllo
```

Lanciare anche i test in `tests/private/` (PDA in due parti, fornitori, abbinamento pratiche, portale, moduli). Le suite usano porte e cartelle temporanee proprie, quindi possono girare insieme; non lanciarle durante `npm run verifica`, che va eseguito prima di pubblicare.

## 6. Rigenerare e reinstallare

1. `npm run setup` compila **l'ultimo commit**: le modifiche all'app senza commit non entrano. I moduli privati non sono mai nel Setup.
2. Chiudere Wattly e copiare database e modulo installato.
3. Eseguire il Setup, poi sostituire la cartella del modulo in `%LOCALAPPDATA%\Wattly\data\moduli\` con quella compilata.
4. Se cambiano le schermate, rigenerarle con `npm run schermate`.

## 7. Verificare l'app installata

- L'app si avvia e il modulo è acceso con la versione nuova.
- Numero di clienti, forniture e pratiche uguale a prima.
- Le regole nuove si vedono nella scheda del fornitore. Quelle modificate a mano dall'agenzia vanno controllate una per una.
- Una PDA per fornitore si compila con una scheda vera.

Se i modelli sono cambiati, rilanciare l'inventario del mese sul modulo installato, con lo stesso confronto: così la base per il mese dopo è quella giusta.

Chiudere annotando che cosa è cambiato, che cosa resta da chiedere ai fornitori e la data del prossimo controllo.
