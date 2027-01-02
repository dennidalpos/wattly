# Wattly

[English](README.md) · **Italiano**

Wattly è un gestionale per team di **agenti plurimandatari** luce e gas, pensato per girare su un PC dell'ufficio e
essere usato in rete locale (LAN). Ogni agente accede con il proprio utente, vede solo il proprio portafoglio
e, se l'installazione ha un connettore per il portale del mandante, vi collega il proprio account per ricevere in
automatico stato delle pratiche, provvigioni, piani provvigionali e modulistica/CTE aggiornata.

L'interfaccia e i messaggi sono in **italiano**, come gli export Excel/CSV e i moduli PDF, perché riguardano il mercato
italiano. La finestra di avvio e l'installazione seguono la lingua di Windows (italiano o inglese).

Nome dell'agenzia e soglie di avviso si configurano in **Impostazioni → Azienda**; il portale di un [modulo](#moduli) e i suoi orari di aggiornamento in
**Impostazioni → Moduli**: l'app non contiene riferimenti a percorsi del PC. Si possono gestire più
agenzie: sulle PDA compaiono nome e codice agente del mandato della pratica o dell'agente per il fornitore scelto (*Fornitori e agenzie → Mandati*); se le agenzie possibili sono più di una, si sceglie *Agenzia o fornitori diretti* nella pagina.

## Schermate

Dati inventati.

| Oggi | Pratiche e scadenze |
|---|---|
| ![Pagina Oggi: scadenze, pratiche KO e documenti d'identità](docs/images/today-it.png) | ![Tabella delle pratiche con scadenze e stati](docs/images/contracts-it.png) |
| **Clienti** | **Passo successivo per ogni cliente** |
| ![Elenco dei clienti con scadenze, contatti e i pulsanti Importa ed Esporta tutto](docs/images/clients-it.png) | ![Scheda cliente: linguette con ciò che manca e pratiche](docs/images/client-it.png) |
| **Provvigioni** | **Piani provvigionali** |
| ![Provvigioni: totali e cifre per agenzia, mandato e fornitore](docs/images/commissions-it.png) | ![Piani: importi concordati per fornitore, offerta e tipo di cliente](docs/images/plans-it.png) |
| **Documenti e CTE, con lo Storico** | **Un fornitore, con documenti e regole** |
| ![Storico: CTE scadute, con il motivo per cui non si usano più](docs/images/offers-it.png) | ![Fornitori: elenco e pagina del fornitore scelto, con recapiti, documenti e regole](docs/images/suppliers-it.png) |
| **Agenzie con le loro cifre** | **Lo spazio di un'agenzia** |
| ![Agenzie: totale generale e cifre di ogni agenzia e dei fornitori diretti](docs/images/mandates-it.png) | ![Spazio di un'agenzia: cifre, dati e mandati](docs/images/affiliation-it.png) |
| **Preferenze** | **Su telefono** |
| ![Preferenze: tema, colore principale, testo, densità, larghezza e schermata di accesso](docs/images/preferences-it.png) | <img src="docs/images/phone-it.png" alt="Scheda cliente su telefono" width="260"> |

## Preferenze e personalizzazione

In **Impostazioni → Profilo → Preferenze** ogni utente sceglie, per sé e su ogni PC da cui entra:

- **tema** (chiaro, scuro, ad alto contrasto o come il sistema) e **colore principale** tra 5 (azzurro, verde, viola, arancio, ardesia), verificati per contrasto WCAG AA su tutte le 15 combinazioni tema × colore (e AAA in *Alto contrasto*). Il controllo automatico copre anche i toni semantici, i profili modulo (*Privati*, *Condomini*, *Aziende*), i bordi UI, gli avvisi richiudibili (`CollapsibleNotice`) e i veli scuri delle finestre. Nei temi scuri le selezioni attive restano morbide e leggibili (inclusa *Ardesia*), i bordi dei pulsanti primari e di pericolo seguono il riempimento, e avvisi informativi, notifiche e stati intermedi della pratica (*Firmato*, *In lavorazione*, *Da fatturare*) mantengono un blu informativo fisso indipendente dal colore scelto;
- **righe alternate** nelle tabelle, **numero di riga** nelle tabelle acceso o spento e **meno animazioni**. *Ripristina aspetto*, anch'esso lì, riporta tema, colore e disposizione a quelli di partenza;
- **dimensione del testo**, **spazio tra le righe** di tabelle ed elenchi, **larghezza delle pagine**;
- **riquadri a scorrimento**: tabelle ed elenchi lunghi scorrono dentro il loro riquadro con l'intestazione fissa, invece di allungare la pagina;
- **oscuramento su inattività**: overlay visivo opzionale dopo 1–60 minuti di inattività (spento di default), senza uscita dall'account; si riaccende su attività del PC nella finestra di Wattly e su attività della pagina nel browser, mouse sopra un PDF compreso, e il clic o il tasto che la riaccende non fa altro. Con **Chiedi la password allo sblocco** (spento di default) il server blocca l'accesso in tutte le finestre finché non si scrive la password: ricaricare non lo aggira, ciò che si stava scrivendo resta e i lavori avviati continuano;
- **schermata di accesso**: *Rete elettrica*, *Onde trifase*, *Parco eolico*, *Campo solare*, *Plasma*, *Città dei consumi* o *A rotazione*, con l'anteprima; prima dell'accesso il PC mostra quella dell'ultimo utente;
- **pagina all'accesso**, **righe mostrate per volta** nelle tabelle, e due pulsanti per togliere i filtri ricordati e ripristinare colonne e ordinamenti.

Chi gestisce le impostazioni carica anche il **logo dell'organizzazione** (PNG, JPEG, WebP o SVG fino a 512 KB), che compare nel menu
laterale e nella pagina di accesso, dietro la quale si muove la scena scelta in Aspetto, che segue il puntatore e risponde al clic (ferma con «riduci movimento» del sistema o *Meno animazioni*). La pagina di accesso è sempre scura, riprende l'ultimo colore principale usato in quel browser e precompila l'**ultimo nome utente** usato (la password è sempre richiesta). Il menu laterale ha sette voci con le rispettive sottovoci richiudibili (tutte chiuse all'inizio, scelta ricordata ed espandibile dalle Preferenze) e ripetute come linguette in alto. **Riduci il menu**, in basso, lo stringe alle sole icone (lasciando le pagine nelle linguette).
I numeri del menu, ripetuti sulle linguette, sono i dati da correggere (*Clienti → Da completare*), le forniture da ricontattare (*Pratiche → Scadenze*) e le pratiche KO (*Pratiche → Elenco*, oppure a *Portali → Pratiche dal portale* se arrivano tutte dal portale), gli stessi di *Oggi*. Comprendono gli storni che ci sono solo sul portale, senza pratica: *Elenco* e *Pratiche dal portale* dicono quanti sono e portano a vederli. Di quelle del portale contano solo le recenti (contratto degli ultimi 120 giorni o cambio negli ultimi 7): in *Pratiche dal portale* sono il gruppo *KO da gestire*, mentre *KO* le ha tutte. La **barra superiore condivisa** resta fissa in cima ad altezza costante tra tutte le pagine (nessun salto verticale cambiando scheda) e ospita breadcrumb compatti (freccia `←` e percorso senza etichette duplicate, fedeli alla pagina di provenienza e coerenti anche in *Nuovo cliente da bolletta*, *Impostazioni* a riquadri e *Moduli da compilare*; su telefono sotto 640 px il percorso si riduce al collegamento compatto `← <Origine>`), titolo e schede della pagina come **etichette-pulsante contornate** con stato attivo evidenziato (su schermi stretti la tab attiva scorre automaticamente in vista), comprimendo le etichette secondarie sotto `xl`/`2xl` per lasciare leggibili titolo e breadcrumb già da 768 px e 1280 px senza scorrimento orizzontale, tenendo a portata di mano ricerca, **Nuovo** (cliente, anche da bolletta, e pratica), **Segnala problema / Screenshot** dal menu utente (catture in-app multi-screen con ritaglio dell'area, frecce, riquadri, annotazioni di testo e anteprima bozza email con le specifiche dell'area ripresa, pronta da copiare nel client di posta), gli **Avvisi** (forniture da ricontattare, pratiche KO, pratiche ferme, portali con l'ultimo aggiornamento non riuscito) e il menu dell'utente (account, preferenze, lingua, uscita). Ogni pagina e scheda espone solo i testi e i riquadri pertinenti al proprio contesto (spiegazioni accessorie e guide manuali richiudibili o dentro `ⓘ`, KPI finanziari dell'agenzia visibili nelle sole schede *Dati e mandati* e *Provvigioni e piani*, avvisi fiscali e riferimenti normativi filtrati in base alla figura agente). **Cerca** (`Ctrl+K`)
trova clienti, forniture, pratiche e pagine da qualsiasi punto, tra ciò che l'utente può vedere.
*Elenco*, *Scadenze* e *Documenti e CTE* tengono in vista i filtri principali e gli altri nel pannello *Filtri*, dove su telefono stanno tutti. L'elenco si aggiorna mentre si scrive nella ricerca. **Impostazioni → Informazioni** riporta versione (con numero di build e commit), sviluppatore, licenza e le librerie
open source usate, con versione e licenza; l'amministratore vi trova **Riavvia Wattly** (tutti perdono la connessione per qualche secondo).

## Avvio (PC server d'ufficio)

### Con l'installatore (Windows)

1. Scaricare `Wattly-<versione>-Setup.exe` dall'[ultima versione pubblicata](https://github.com/dennidalpos/wattly/releases/latest) ed eseguirlo.
   Servono Windows 10 o 11 a 64 bit e nessun diritto di amministratore; tutto ciò che serve, anche Node.js, è incluso.
2. L'installatore non è firmato, quindi Windows può mostrare «PC protetto da Windows» con **autore sconosciuto**, e un antivirus può fermarlo:
   vedere [Se Windows o l'antivirus blocca Wattly](#se-windows-o-lantivirus-blocca-wattly).
3. Wattly si apre nella [sua finestra](#la-finestra-di-wattly); dai PC dei colleghi si usa il browser, su `http://<IP-DEL-SERVER>:3000`.
   La prima volta Windows chiede di consentire Node.js sulla rete privata: confermare.
4. Nel menu Start ci sono *Wattly*, *Chiudi Wattly* e *Dati di Wattly*. Per far partire Wattly da solo all'accesso a Windows, spuntare la casella
   nell'installatore (per cambiare idea basta eseguirlo di nuovo): compare solo l'icona accanto all'orologio, senza finestra.

Il programma è in `%LOCALAPPDATA%\Programs\Wattly`, i dati in `%LOCALAPPDATA%\Wattly\data`. **Per aggiornare** si esegue il Setup della versione nuova,
che prima chiude Wattly in modo ordinato. Dopo, ricaricare le pagine rimaste aperte nel browser (F5). Aggiornamento e disinstallazione non toccano i dati: per eliminarli si cancella a mano `%LOCALAPPDATA%\Wattly`.
La disinstallazione toglie anche `%LOCALAPPDATA%\Wattly\finestra`: posizione della finestra, accesso e memoria delle pagine viste, come quella di un browser.
Ogni utente di Windows ha la propria installazione e i propri dati. Per passare da una copia dei sorgenti, chiudere Wattly e copiare il contenuto della sua
cartella `data` in `%LOCALAPPDATA%\Wattly\data`; l'installatore non contiene [moduli](#moduli).

### Senza installazione (ZIP)

Se sul PC il Setup viene bloccato, nella [stessa pagina](https://github.com/dennidalpos/wattly/releases/latest) c'è `Wattly-<versione>-browser.zip`: lo stesso Wattly, senza installatore e senza la finestra, da usare nel browser.
L'unico programma che contiene è `node.exe`, firmato da OpenJS Foundation; restano senza firma alcune librerie. Può quindi incontrare meno blocchi, ma non è provato con ogni antivirus.

1. Estrarre tutto lo ZIP dove la cartella può restare, per esempio in *Documenti*, e aprire **Avvia Wattly**. Si apre il browser su `http://localhost:3000`; la finestra nera ridotta a icona è Wattly, e chiudendola si spegne per tutti.
2. **Chiudi Wattly** lo spegne. **Collegamenti Wattly** crea i collegamenti *Wattly nel browser* sul desktop e nel menu Start e, se si vuole, l'avvio con Windows; li toglie anche.
3. **Per aggiornare**: *Chiudi Wattly*, eliminare la cartella, estrarre lo ZIP nuovo nello stesso punto e aprire *Avvia Wattly*. Se si sposta la cartella, rifare i collegamenti.

I dati sono gli stessi della versione installata, in `%LOCALAPPDATA%\Wattly\data`: si passa dall'una all'altra senza spostarli, ma è accesa una sola alla volta e devono avere la stessa versione. L'avvio con Windows si attiva in una sola delle due.

### Se Windows o l'antivirus blocca Wattly

Se il blocco resta, provare la versione [senza installazione](#senza-installazione-zip).

**Prima di tutto controllare il file.** Scaricarlo solo dalla [pagina delle versioni](https://github.com/dennidalpos/wattly/releases/latest), poi confrontare il risultato di
`Get-FileHash .\Wattly-<versione>-Setup.exe` (PowerShell; per lo ZIP, il suo nome) con il file `.sha256` accanto. Se non coincidono, eliminarlo e non aprirlo.
Per un altro PC copiare quello stesso file, anche con una chiavetta: un Setup ricompilato è un file nuovo, che Windows e gli antivirus non hanno mai visto.

| Avviso | Che cosa fare |
|---|---|
| **PC protetto da Windows** (SmartScreen) | *Ulteriori informazioni → Esegui comunque* |
| **Controllo intelligente delle app** (Smart App Control) ha bloccato l'app | Non si può fare un'eccezione per una sola app: usare un altro PC come server. Da questo si lavora con il browser, senza installare nulla |
| **Microsoft Defender** mette il file in quarantena | *Sicurezza di Windows → Protezione da virus e minacce → Cronologia protezione*: ripristinare il file solo se lo SHA256 coincide |
| **Avast, Bitdefender** o un altro antivirus | Ripristinare il file dalla quarantena e aggiungere un'eccezione solo per il Setup e per `%LOCALAPPDATA%\Programs\Wattly` |

Fare un'eccezione solo se lo SHA256 coincide, e mai per tutto il disco o la cartella utente. **Non spegnere l'antivirus.**

### La finestra di Wattly

Nella versione installata, *Wattly* nel menu Start o sul desktop apre Wattly in una finestra sua, sul PC su cui gira. I colleghi continuano a usare il browser.

- **La X chiude solo la finestra.** Wattly resta acceso per i colleghi e la sua icona rimane accanto all'orologio (a volte dietro la freccetta). La prima volta un avviso lo spiega.
- **L'icona**: un clic riapre la finestra; con il tasto destro ci sono *Apri*, *Riavvia* ed *Esci*. Anche aprendo di nuovo *Wattly* la finestra torna in primo piano.
- **Per spegnere Wattly per tutti**: *Esci* sull'icona, oppure *Chiudi Wattly* nel menu Start. Nei primi minuti dopo un avvio la chiusura può durare fino a un minuto. Dopo *Esci* si rientra con utente e password.
- **Nella finestra**: prima di chiudere con modifiche non salvate lo chiede. I collegamenti ad altri siti si aprono nel browser abituale e per i file scaricati chiede dove salvarli. `F5` ricarica; `Alt` con la freccia sinistra o destra, o i pulsanti laterali del mouse, vanno indietro e avanti, chiedendo prima allo stesso modo. `Ctrl+P` stampa,
  `Ctrl` con `+` o `-` cambia la grandezza, `F11` va a schermo intero, `Alt` mostra il menu.
- **Se Wattly si ferma o non parte**, un avviso dice perché, con *Riprova* e un pulsante che apre i registri.

### Dai sorgenti

1. Requisiti: Node.js 24 o successivo. Microsoft Edge serve per generare i modelli PDF.
2. Scaricare il progetto (**Code → Download ZIP** su GitHub, oppure `git clone https://github.com/dennidalpos/wattly.git`) e
   fare doppio clic su **`avvia_app.bat`** nella sua cartella. Al primo avvio (e dopo ogni aggiornamento dei file) installa ciò che serve
   e prepara la versione compilata da solo: non servono altri comandi.
   **Per aggiornare**: chiudere prima Wattly (`Ctrl+C` nella sua finestra), poi sostituire i file ed eseguire di nuovo `avvia_app.bat`. Con Wattly acceso si ferma senza modificare nulla.
3. Sul PC server: `http://localhost:3000`. Dai PC dei colleghi: `http://<IP-DEL-SERVER>:3000` (l'indirizzo è stampato all'avvio).
   Alla prima esecuzione Windows chiede di consentire Node.js sulla rete privata: confermare.
4. Lasciare aperta la finestra che compare: chiudendola Wattly si spegne. Dopo un riavvio del PC eseguire di nuovo `avvia_app.bat`.
   Facoltativo: `scripts/windows/avvio_automatico.ps1` fa partire Wattly all'accesso a Windows (operazione pianificata).

### Primo accesso

I passi dall'app vuota alla prima pratica, per amministratore e agente, sono nella guida [Primo avvio](docs/primo-avvio.md).

Un'installazione nuova non ha una password iniziale: la prima pagina chiede di scegliere quella dell'amministratore (utente `admin`), almeno 8 caratteri,
e fa entrare. Funziona una volta sola e solo dal PC dove gira Wattly, aperto come `localhost`, con il nome del PC o con un suo indirizzo; dagli altri PC si legge solo dove farlo.
Con un proxy o un tunnel verso Wattly, scegliere la password **prima** di accenderlo: il server rifiuta quelli che si dichiarano, ma uno che non lo fa farebbe sembrare di questo PC chi sta fuori. Deve passare l'indirizzo chiesto (`Host` o `X-Forwarded-Host`): senza HTTPS, se lo cambia e non lo dice, Wattly rifiuta l'accesso e ogni modifica fatta dalla pagina.
Senza un browser, dallo stesso PC: `POST /api/auth/setup` con il JSON `{"password": "…", "confirm": "…"}`.

Un'installazione fatta con la versione 1.3.2 o precedente, o una sua copia ripristinata, conserva la sua password. Se è ancora quella pubblicata allora (`admin`), si può solo
sceglierne una nuova o uscire, da qualunque PC: il server rifiuta tutto il resto.

### Connessione cifrata (HTTPS) in rete locale

Senza certificato il gestionale usa `http://`: in rete locale le password viaggiano in chiaro.
Per cifrare: eseguire una volta `scripts/windows/crea_certificato_https.ps1` (crea `data/https/certificato.pfx`), poi riavviare.
Da quel momento l'indirizzo è `https://<IP-DEL-SERVER>:3000`; il browser avvisa che il certificato non è
riconosciuto: si può installare `data/https/certificato.cer` sui PC dei colleghi
(«Autorità di certificazione radice attendibili») per togliere l'avviso. La finestra di Wattly sul PC server lo accetta da sola. In alternativa si può indicare
un certificato proprio con le variabili `HTTPS_PFX` e `HTTPS_PASSPHRASE`.
Un certificato creato con la versione 1.3.2 o precedente può non essere accettato su un indirizzo con l'IP: rieseguire lo script e installare il nuovo `certificato.cer` sui PC dei colleghi.
Nella versione installata il certificato va in `%LOCALAPPDATA%\Wattly\data\https` e lo script si esegue così:

```powershell
powershell -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\Programs\Wattly\scripts\windows\crea_certificato_https.ps1"
```

### Copie di sicurezza e ripristino

- **Automatiche**: ogni giorno dall'ora scelta (predefinita 13:00) in **Impostazioni → Dati → Copie di sicurezza e ripristino**: cartelle autonome numerate per retention (`backup_01_AAAA-MM-GG_HHMMSS` … `backup_NN_…`, fino al limite impostato, 14 di default). Ogni slot conserva l'alberatura pulita di `data/` (`wattly.db`, `.secret.key`, `uploads/`, `modulistica/`, `templates/`, `portale/`, `moduli/`, `https/`, `backup.json`) e riutilizza i file invariati dallo slot precedente tramite hardlink NTFS (con fallback a copia, per esempio sui dischi exFAT, dove ogni copia occupa tutto il suo peso), occupando poco spazio su disco. Un file uguale in più copie è un file solo sul disco: non modificare i file dentro una cartella delle copie. Più PC possono usare la stessa cartella: ognuno numera e toglie solo le proprie copie, e quelle di un altro PC sono indicate nell'elenco; se un PC non si usa più, le sue vanno tolte a mano. Le vecchie copie Formato 1 (`db/` + `chiave/` + `file/`) restano pienamente ripristinabili e seguono il limite impostato (*Copie di sicurezza da tenere*) una volta riuscite le nuove copie Formato 2.
  Cartella predefinita `backup/` accanto all'app (`%LOCALAPPDATA%\Wattly\data_backup` nella versione installata): **conviene indicarne una su un altro disco o sincronizzata**
  (OneDrive, Google Drive), altrimenti un guasto del PC fa perdere anche le copie. Serve un percorso completo, fuori dalla cartella dei dati.
  Un file che non si riesce a leggere viene segnalato, non ferma la copia degli altri, e nella copia nuova resta com'era in quella prima. Una copia interrotta a metà, o su un disco pieno, non conta e non toglie quelle buone: una vecchia si elimina solo quando quella nuova è al suo posto. Se l'installazione ha cartelle private fuori da Git
  (`server/src/private`, `tests/private`, `docs/private`, `documentazione`), vengono copiate in `privato/<data>` nei giorni in cui cambiano.
- **Chi le può scaricare**: il permesso *Copie di sicurezza* dà accesso al database intero, quindi ai dati di tutti i clienti: va dato solo a chi può vederli. La cartella delle copie la cambia solo l'Amministratore; le altre impostazioni delle copie anche chi ha questo permesso o quello delle impostazioni.
- **Ripristino e gestione copie dalla pagina**: in **Impostazioni → Dati → Copie di sicurezza e ripristino → Ripristina una copia**, solo per l'Amministratore e con la sua password. Dalla pagina è possibile anche **gestire ed eliminare** le copie di sicurezza esistenti (previa conferma, preservando gli hardlink NTFS condivisi dagli altri slot). Sia la cartella di destinazione sia la cartella in cui cercare possono essere scelte con il **selettore cartelle nativo di Windows** (*Sfoglia…*, con fallback sfoglia-cartelle lato server se usato da un altro PC in LAN) oltre che scrivendo il percorso a mano; di ognuna si vede quanti clienti e pratiche contiene. Wattly salva prima i dati di adesso, poi si riavvia con quelli della copia e tutti rientrano.
  I dati di prima restano accanto in `data_prima_del_ripristino_<data>` e vengono eliminati automaticamente quando l'Amministratore clicca **Ho letto** nell'avviso post-ripristino (eventuali residui più vecchi di 7 giorni si rimuovono automaticamente all'avvio; resta sempre la copia di sicurezza nella cartella backup); se la copia non si apre tornano da soli. Avvisi email e letture automatiche dei portali aspettano che
  l'Amministratore legga l'esito. Un modulo resta acceso solo se lo è adesso e nella copia ha gli stessi file: gli altri tornano spenti. Per tornare indietro si ripristina la copia fatta appena prima. Cartella delle copie e certificato HTTPS restano quelli di adesso.
- **Backup e ripristino di singoli profili**: ogni utente può esportare il proprio profilo completo (`.wattly-profilo`, password del file facoltativa, senza mai includere l'hash della password di accesso a Wattly) da **Impostazioni → Profilo → Il mio account**; l'Amministratore può esportare e ripristinare qualsiasi profilo da **Impostazioni → Dati → Copie di sicurezza e ripristino**. Il ripristino abbina l'utente originale o ne crea uno nuovo, non assegna mai i dati di nascosto a un Amministratore e non ne crea: un utente nuovo ha il ruolo del file solo se qui c'è e non è Amministratore. **Unisci** aggiunge ciò che manca e lascia com'è ciò che c'è, quindi ripeterlo non fa doppioni; **Sostituisci** toglie prima i dati di quell'utente, e i file dei clienti e dei mandati tolti vanno in `_eliminati`. Entra tutto o niente, e prima si fa una copia di sicurezza. Le note dell'Amministratore su un utente ci sono solo se esporta un Amministratore.
- **Ripristino senza la pagina**, quando Wattly non si apre: a gestionale spento, `scripts/windows/ripristina_backup.ps1 -Backup "<cartella delle copie>"` (elenca le copie con `-Elenco`, sceglie l'ultima
  se non indicata). La cartella `data` attuale è rinominata `data_prima_del_ripristino_<data>`,
  solo quando la copia è completa, e Wattly la elimina da solo quando ha più di 7 giorni: lo script non fa prima una copia di sicurezza, quindi se quei dati servono ancora vanno copiati altrove. Le copie del database non utilizzabili vengono saltate, dicendolo.
  Vale ciò che fa la pagina: tutti devono entrare di nuovo, e i moduli non uguali a quelli accesi adesso tornano spenti, dicendo quali. Serve Node.js (nella versione installata c'è già).
  Se il ripristino si interrompe (per esempio manca la corrente), rilanciare lo stesso comando: finché la cartella `data` manca, Wattly non parte e lo ricorda.
  Nella versione installata, chiudere Wattly dal menu Start ed eseguire:

  ```powershell
  powershell -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\Programs\Wattly\scripts\windows\ripristina_backup.ps1" -Backup "$env:LOCALAPPDATA\Wattly\data_backup"
  ```

### Passare a una versione nuova con i propri dati

I dati di una versione precedente si aprono con quella nuova: al primo avvio Wattly adegua da solo la struttura del database e scrive la versione nel registro.

1. In **Impostazioni → Dati → Copie di sicurezza e ripristino** premere *Esegui copia ora* e controllare che finisca senza errori.
2. Installare la versione nuova: il Setup chiude Wattly da solo (con lo ZIP o dai sorgenti, chiuderlo prima). Sullo stesso PC i dati restano al loro posto: non serve ripristinarli.
3. Solo su un altro PC, o su un'installazione vuota: ripristinare la copia dalla pagina, indicando la sua cartella, oppure con lo script qui sopra prima di avviare. I moduli lì tornano spenti: li riaccende l'Amministratore.
4. Avviare e controllare che clienti e pratiche ci siano tutti.

Prima di adeguare dati già in uso, Wattly salva da solo una copia del database in `data/copie_aggiornamento`, con data, ora e versione del database nel nome
(`wattly_2027-01-10_090000_v11.db`), e scrive nel registro dov'è. Restano le ultime 3. Se la copia non riesce, per esempio a disco pieno, Wattly non aggiorna nulla, non parte e lo dice.
Se è l'aggiornamento a non riuscire, i dati restano com'erano: Wattly non parte e dice perché e che cosa fare.
Il backup giornaliero e lo script di ripristino non usano questa cartella: la copia del punto 1 serve comunque, perché comprende anche i documenti.

Una versione più vecchia non apre dati già passati a una più nuova: si ferma senza toccarli e dice perché, nella finestra e nel registro (`data/logs`); con l'avvio automatico all'accesso a Windows solo nel registro (dalla 1.5.0 la versione installata lo mostra anche nella sua finestra). Le versioni fino alla 1.3.2 non hanno questo controllo.
**Per tornare alla versione di prima** (ciò che si è scritto dopo l'aggiornamento resta solo nel database messo da parte):

1. Chiudere Wattly.
2. Spostare fuori dalla cartella `data` il file `wattly.db` e, se ci sono, `wattly.db-wal` e `wattly.db-shm`: lasciati lì, rovinerebbero il database rimesso.
3. Copiare in `data` il file voluto di `data/copie_aggiornamento` e rinominarlo `wattly.db`. I documenti restano al loro posto; quelli eliminati dopo l'aggiornamento
   sono in `data/uploads/_eliminati`: per riaprirli dalle schede tornate vanno rimessi a mano nella stessa cartella di `data/uploads`.
4. Rimettere la versione di prima e avviarla. Con quella nuova i dati verrebbero adeguati di nuovo.

### Dati di un agente o di tutti

Chi può vedere i clienti di tutti (Amministratore, backoffice) entrando vede **solo i propri dati**. Dal selettore in alto sceglie un agente attivo o **Tutti gli agenti**: elenchi, totali, ricerca, mappa,
mandati, compensi ed esportazioni seguono la scelta. Con un agente scelto un avviso lo ricorda: si può modificare, i clienti nuovi vanno a lui e nel registro resta il nome di chi scrive. A ogni accesso si riparte dai propri dati.
I clienti di un utente disattivato si vedono con *Tutti gli agenti*.

### Avvisi delle scadenze per email

In **Impostazioni → Azienda → Avvisi email**, spenti finché non si attivano. Si indica la casella (server SMTP, porta, cifratura, utente, password, mittente) e si manda una prova.
Ogni agente riceve poi al massimo un'email al giorno, all'indirizzo della sua scheda utente, con le forniture e i documenti d'identità dei propri clienti,
i propri mandati e i documenti che scadono entro 120, 60 o 30 giorni; ogni scadenza è segnalata una volta a 120 giorni, una a 60 e una a 30. Ai clienti non viene scritto nulla. I messaggi contengono nomi dei
clienti e codici delle forniture. La password della casella è cifrata e va riscritta se cambiano il server o l'utente.

Il preavviso di *Oggi* e di *Da ricontattare*, usato anche dal filtro delle scadenze CE in *Clienti* e dal colore ambra delle scadenze delle forniture, è a parte (**Impostazioni → Azienda**): 120 giorni nelle installazioni nuove, per arrivare prima delle proposte di rinnovo;
quelle già in uso tengono il valore che avevano. Una fornitura già rinnovata da una pratica più recente, dalla firma in poi, non compare più tra quelle da ricontattare (né in *Elenco Clienti* — prossima scadenza e filtro scadenze CE —, in *Scadenze* e negli avvisi email); la pratica vecchia tiene stato e provvigioni. Aggiornando, le scadenze già entro 120 giorni non partono tutte insieme per email: seguono i passi a 60 e a 30.

Nella stessa pagina si sceglie dopo quanti giorni una pratica è *ferma*: 3 per una bozza, 2 per una firmata, 15 in lavorazione o in verifica. I giorni si contano dall'ultimo cambio di stato; per le pratiche già in archivio all'aggiornamento, dalla firma o, se manca, dalla creazione.

### Diagnostica

- Registro del server: `data/logs/server_AAAA-MM-GG.log` (conservati 30 giorni).
- Finestra di Wattly (versione installata): `finestra.log` e `avvio.log` in `%LOCALAPPDATA%\Wattly\finestra`.
- Registro attività (chi ha salvato, eliminato, importato, con esito): **Impostazioni → Dati → Registro attività**. Le ricerche sulla mappa non vi compaiono. Gli eventi restano 12 mesi; un Amministratore può scegliere da 6 a 24 o cancellare un periodo. Il registro si esporta in Excel o CSV con i filtri attivi.
- Al riavvio il server controlla che la struttura del database corrisponda a quella attesa e lo scrive nel registro.

## Flusso di lavoro dell'agente

| Voce di menu | A cosa serve |
|---|---|
| **Oggi** | Solo ciò che richiede un'azione: pratiche KO (dal portale e inserite a mano) e storni che ci sono solo sul portale (una pratica conta una volta, anche dopo un cambio di agente), pratiche ferme prima dell'attivazione (da firmare, da caricare, in lavorazione o in verifica da troppi giorni), cambi di stato dal portale, richiami di oggi e arretrati, clienti con fornitura in scadenza (senza quelli rimandati a un richiamo futuro), documenti d'identità, mandati e loro documenti in scadenza. Su un gestionale nuovo mostra i **Primi passi**; completato il primo, resta una riga con il prossimo e *Mostra i passi* per vederli tutti. Restano nel menu utente; una volta completati (o nascosti) non tornano, da qualsiasi PC, finché Wattly non riparte senza dati. |
| **Clienti** | Consultare, aggiornare e inserire clienti. La scheda resta su una sola pagina con le linguette (*Anagrafica*, *Forniture*, *Pratiche*, *Note e cronologia*, *Tutti gli allegati*), indicatori di stato e azioni rapide contestuali (*Verifica regole*, *Compila PDA*, *Allega CTE*, *PDF unico*); le schermate collegate mostrano i breadcrumbs per tornare alla pagina di origine. Nuovo cliente anche partendo da una bolletta. In *Elenco*, **Importa** apre *Importa clienti*, **Esporta tutto** salva l'archivio in Excel o CSV e **Scheda PDF** scarica i moduli vuoti o importa una scheda compilata. *Mappa* mostra le forniture su OpenStreetMap, se è accesa. *Da completare* raccoglie tutto ciò che è sbagliato o manca nelle schede, in tre livelli: *Da correggere* (codici e CAP errati, possibili doppioni, contratti scaduti da rinnovare o chiudere), *Da completare* (contatti, indirizzi, POD/PDR, mandato, consenso privacy senza modulo firmato, indirizzi non trovati sulla mappa) e *Facoltativi*; ogni voce dice se manca un allegato, manca un campo o un campo è errato. I clienti possono avere etichette libere (es. *Condominio X*, *Referral*), con i suggerimenti di quelle già usate: filtrano l'elenco, si aggiungono o si tolgono su più clienti insieme, passano con il cliente a un nuovo agente e si importano da una colonna *Etichette* (solo nelle schede nuove). |
| **Pratiche** | *Elenco* (**Nuova pratica** fa scegliere il cliente e apre il modulo nella sua scheda, **Esporta tutto** salva l'archivio in Excel o CSV, **Aggiorna da file** apre [*Aggiorna da file*](#aggiorna-da-file)), *Scadenze* (forniture con una scadenza, la più vicina in alto; le già scadute in fondo; con l'ultimo contatto e il richiamo di ogni cliente; sopra, mandati e documenti in scadenza), *Zone servite* (un fornitore vende in un comune, CAP o REMI?) e *Moduli da compilare*: la *Scheda raccolta dati* e, se un modulo le porta, le *PDA precompilate* nella stessa pagina, con il cliente che resta scelto. Con un modulo che legge un portale il filtro **Origine** divide le pratiche inserite in Wattly da quelle arrivate dal portale. |
| **Provvigioni** | *Riepilogo* (importi pagati, da fatturare, in lavorazione, persi per KO e stornati; le stesse cifre divise per agenzia, mandato e fornitore, con righe da aprire: ognuna è la somma di quelle che contiene; con un portale collegato, anche da dove arrivano gli importi, le pratiche lasciate fuori dai totali e i totali contati come nella sua dashboard), *Piani*, in una pagina sola, con la scelta di agenzia e mandato: *Piani scritti a mano* per i mandati senza portale e, con un modulo che legge un portale, *Piani dal portale*, con filtro **Tutti i fornitori** predefinito, colonna Fornitore e PDF per singolo fornitore, e i piani scritti a mano che per questo non contano; *Registro compensi* (proposte dalle provvigioni pagate, anno per data d'incasso, allegati, confronto con l'estratto conto trimestrale ed Excel per il commercialista, senza calcolare tasse o contributi; nel confronto le pratiche KO si leggono con il loro importo ma non contano nell'atteso; massimali e minimali Enasarco sono solo un riferimento, con l'anno a cui appartengono finché non ci sono quelli nuovi; gli importi si scrivono anche come `1.250,50` e uno che non si legge viene rifiutato). |
| **Documenti e CTE** | Le offerte con la modulistica, divise in *Disponibili* e *Storico*. |
| **Fornitori e agenzie** | *Fornitori* (ricerca sempre in vista, filtri dietro il pulsante *Filtri*; aprendone uno: recapiti, documenti e regole), *Agenzie* (il totale generale e le cifre di ognuna e dei *Fornitori diretti*, che riuniscono i mandati diretti; ogni nome apre il suo spazio, con dati, provvigioni e piani, fornitori e regole, documenti), *Mandati* (con i codici agente: nessuno, uno o più per mandato). Finché manca qualcosa, in alto si vede cosa è fatto e qual è il prossimo passo. |
| **Portali** | C'è solo con un modulo che legge un portale. *Pratiche dal portale* (solo righe di portali con modulo acceso, agenzia abbinata e account collegato; colonna e filtro **Agenzia**, filtro stato dai soli stati scaricati, avviso per portali da completare, **Aggiorna da file**; totali provvigioni invariati) e *Accessi ai portali*. |
| **Impostazioni** | In fondo al menu: sei pagine fatte di riquadri che partono aperti e si possono chiudere. Ognuno vede solo ciò che il suo ruolo permette. *Profilo*: i propri dati, la password e le preferenze. *Azienda*: organizzazione, scrittura dei campi (tutto maiuscolo, salvo diversa scelta) e logo, modelli PDF, avvisi email. *Utenti*: elenco (con la spunta *Segue clienti propri*, mantenuta anche se un agente diventa Amministratore), ruoli e permessi, passaggio clienti. *Dati*: copie di sicurezza e ripristino, registro attività. [*Moduli*](#moduli). *Informazioni*: versione, crediti e *Riferimenti*, cioè le norme di cui tiene conto il gestionale, con i collegamenti ai testi ufficiali. |

I dati inseriti a mano sono controllati al salvataggio (codice fiscale, P.IVA, IBAN, email, telefoni, CAP, provincia, date, SDI, ATECO, POD/PDR, doppioni anche tra
agenti; nelle pratiche stato, date, durata e importi): l'errore compare sotto il campo. Si controlla solo ciò che cambia, quindi una scheda vecchia resta modificabile.
Due dati validi che si contraddicono (codice fiscale e nome, comune e provincia, rilascio e scadenza del documento) non bloccano: compaiono in *Da completare*. La stessa persona può avere una scheda privata e una aziendale con lo stesso
codice fiscale, non di più. Un POD è `IT` + 3 cifre + `E` + 8 cifre; quelli di Areti (Roma, `IT002E`) possono finire con 7 cifre e una lettera. *Importa clienti* (in `/clienti/importa`) mette a disposizione un modello Excel scaricabile a 3 fogli (`Dati`, `Istruzioni`, `Esempi`): compilando il foglio `Dati` l'importazione riconosce da sola tutte le colonne senza abbinamento manuale, mentre qualsiasi altro file Excel o CSV si abbina a mano. *Importa clienti* segue la stessa regola: conta prima la scheda che ha già il POD/PDR, poi il
tipo indicato dalla riga (colonna del tipo cliente, P.IVA o forma societaria); senza tipo la riga va sulla scheda privata.
I valori del file che non si riconoscono (codici, date, stati, province) non vengono indovinati: l'esito della riga li elenca e, per le schede
nuove, restano nelle note. Una riga senza codici va sulla scheda con lo stesso nome solo se è una sola e non ha codice fiscale né P.IVA: l'esito lo dice. Una scheda nuova con lo stesso nome di un'altra, o con le stesse parole in un altro ordine, viene creata con un avviso di possibile doppione. Conviene sempre partire dalla simulazione. Al massimo 5000 righe per file.
Nelle righe di un'azienda il codice fiscale del titolare compila anche il legale rappresentante, con il nome se è nel file o se si riconosce nella
ragione sociale, da cui viene tolto "(P.IVA)". Per le ditte individuali senza codice fiscale aziendale, le PDA stampano quello del titolare. Il telefono fisso va nel telefono aziendale, quello che la scheda mostra.
Un POD/PDR già in un'altra scheda si aggiunge a mano solo confermando voltura o subentro, e resta annotato in cronologia. Un'email o un numero di telefono già scritto su un altro cliente non blocca: la scheda lo dice sotto il campo, con il nome solo dei clienti che si possono vedere. Chi lascia una pagina con modifiche non salvate (menu, link o tasto
Indietro del browser) riceve una domanda di conferma: vale per tutti i moduli (schede, nuovi clienti, Scheda
raccolta dati, impostazioni, mandati).

**Utenti, ruoli e permessi**: in *Impostazioni → Utenti* ogni utente ha una scheda con i dati anagrafici in campi
separati (nome, cognome, C.F., P.IVA, contatti, indirizzo, IBAN…), inquadramento fiscale e metodo di lavoro (agente di commercio,
procacciatore d'affari, incaricato alla vendita a domicilio, dipendente o interno) e un ruolo. Nuove pratiche e PDA si bloccano solo se nel profilo mancano i dati d'identità: inquadramento, nome, cognome, codice fiscale e, per le società, ragione sociale. Gli altri dati mancanti (per esempio P.IVA, IBAN, REA, SCIA) danno solo un avviso con l'elenco. Gli utenti già presenti al passaggio a questa versione hanno 30 giorni per i dati che bloccano (restano possibili Scheda raccolta dati e modifica delle pratiche esistenti); l'Amministratore può attivare una deroga. Gli avvisi sulle soglie fiscali non bloccano mai, si possono dismettere singolarmente e ripristinare da **Impostazioni → Profilo → Preferenze**. I collegamenti alle fonti normative mostrano etichette descrittive al posto di link generici ripetuti. Wattly controlla solo la forma dei dati
e non sostituisce il commercialista. In *Impostazioni → Utenti → Ruoli e permessi* si
scelgono i permessi di ogni ruolo e se ne creano di nuovi; l'Amministratore ha sempre tutti i permessi, un ruolo senza
permessi vede solo i propri clienti. Solo un Amministratore cambia i ruoli; gli altri gestiscono solo utenti e
ruoli senza permessi che a loro mancano, e danno una nuova password a un altro utente solo se vedono tutti i clienti. Nuova password, disattivazione ed eliminazione sono nel menu *Altre azioni* (⋯) accanto a *Scheda*. La propria password si cambia solo da *Cambia password*, con quella attuale. Un utente con compensi o estratti conto registrati si può solo disattivare, e un mandato con pratiche o estratti conto si imposta come cessato: i dati contabili non vanno persi. Nell'elenco degli utenti
contatti, codice fiscale, IBAN e note li vede solo chi gestisce gli utenti. I codici agente non stanno sulla scheda utente ma nei mandati.

**Passaggio clienti**: compare a chi ha il permesso di riassegnare i clienti (anche il Backoffice), l'unico che può cambiare l'agente di un cliente;
chi non vede tutti i clienti cede solo il proprio portafoglio. Con i mandati passano anche i loro estratti conto trimestrali e i collegamenti ai portali, ma non nome utente e password (i compensi registrati restano a chi li ha incassati):
il nuovo agente accede con i suoi in *Portali → Accessi ai portali*. Mentre uno di quei portali si aggiorna, il passaggio con i mandati viene rifiutato.

**Scheda cliente semplice, profili separati e allegati accanto ai dati**: l'elenco clienti e l'Anagrafica separano **Privati**, **Condomini** e **Aziende / P.IVA** (con campi e modelli PDF v3 dedicati per ciascun profilo, incluso il modulo Condomini). L'Anagrafica mostra solo i dati essenziali (cliente,
contatti e indirizzo, documento d'identità, pagamento); i dati chiesti solo da alcune PDA (per esempio la
residenza del legale rappresentante di un'azienda) sono in *Altri dati*, chiusi finché non servono; quella residenza
è anche nella Scheda raccolta dati per aziende. Il file originale sta accanto ai dati a cui si riferisce: documento d'identità (o visura) accanto ai
suoi campi, nomina amministratore accanto al condominio, bollette accanto a ogni fornitura, contratto firmato accanto a ogni pratica. Prima di caricare un allegato l'utente deve **scegliere obbligatoriamente il tipo di documento da un menu a tendina**, con **testo libero opzionale** dopo la classificazione standard (`PREFISSO_STANDARD - testo opzionale.ext`), anteprima in tempo reale e numerazione automatica in caso di caricamenti multipli o collisioni. *Tutti gli allegati* elenca ogni
file, permette di collegarlo a una fornitura o a una pratica e offre *Rinomina / Riclassifica* sui file esistenti (senza alterare automaticamente i nomi già archiviati). Sia in caricamento sia in *Rinomina / Riclassifica* si possono indicare facoltativamente **data di rilascio e data di scadenza**, visibili in *Tutti gli allegati* e riportate in *Copia dati per il portale* e nei moduli precompilati. Un allegato si elimina da lì o accanto ai suoi dati, dopo una conferma: il file passa in `data/uploads/_eliminati`, da dove si recupera a mano. Wattly non svuota mai quella cartella: per cancellare un file per sempre, eliminarlo lì. Si vedono anche le foto HEIC dell'iPhone: l'anteprima è una copia convertita, il file originale non cambia.

**Eliminare**: tutto ciò che si inserisce si può eliminare, sempre dopo una conferma: il cliente dalla sua scheda (*Altre azioni → Elimina cliente*), la pratica dal suo pannello di modifica, note della cronologia, forniture, allegati, mandati, agenzie, portali, utenti e fornitori.
Un fornitore con pratiche o mandati (anche solo con un livello provvigionale scritto in un mandato), o scritto nel consenso di un cliente, o un utente con clienti, non si elimina finché sono collegati: il fornitore si unisce a un altro (*Altre azioni → Unisci a un altro fornitore*), i clienti si passano a un altro agente. Chi vede solo i propri clienti elimina solo i propri.

**Un fornitore**: la sua pagina, in *Fornitori e agenzie → Fornitori*, tiene insieme recapiti, logo, documenti e regole. *Modifica regole* scrive ciò che *Verifica regole*, nel modulo della pratica, controlla: clienti e operazioni ammessi, regioni, province e CAP esclusi, età, pagamento, contatti. Una voce vuota non blocca nulla.
Se lo stesso fornitore si vende con più agenzie, *Regole di*, in alto, sceglie il livello: il **fornitore** (le sue regole ufficiali, vuote finché non si scrivono), un'**agenzia** (le regole portate dal suo modulo, più le modifiche a mano) o gli **altri mandati** (diretti e agenzie senza modulo, a mano). Ogni livello tiene solo ciò che cambia da quello sopra e ha le sue fonti e zone; ogni voce dice da dove arriva, e *Togli la modifica* torna al livello sotto. Senza regole a nessun livello la verifica lo dice, e non risponde mai che va bene. L'elenco si filtra per agenzia. Se intanto qualcun altro ha cambiato le stesse regole, il salvataggio si ferma con un avviso e la pagina mostra quelle nuove.

**Documenti di mandati, agenzie e fornitori**: la graffetta di ogni mandato, la linguetta *Documenti* di ogni agenzia e il riquadro *Documenti* di ogni fornitore tengono lettere d'incarico, listini e condizioni. Con una scadenza compaiono in *Oggi*, in *Scadenze* e negli avvisi email, come la fine del mandato. Quelli di un mandato li vede solo il suo agente e chi gestisce tutti i mandati.

**Elenco ufficiale dei venditori (3 livelli)**: in *Fornitori* ci sono due schede a tutta larghezza, *I miei fornitori* ed *Elenco ufficiale* (senza menu nascosto). L'elenco ufficiale ARERA (luce e gas) è completamente sfogliabile con paginazione `50 / 100 / 200`, filtri per fornitura/stato/nuovi e aggiunta singola o in blocco con tutti i dati ufficiali (ragione sociale, P.IVA, sito web che precompila la ricerca del logo, sede, contatti clienti e abilitazioni). Si scarica da arera.it solo premendo il pulsante, caricando i file a mano oppure attivando l'aggiornamento periodico opzionale (`Spento` di default, `Ogni 7 giorni` o `Ogni 30 giorni`), senza inviare alcun dato. Ogni fornitore può essere segnato come *Non trattato* (esce dai selettori di nuove pratiche/mandati ma conserva lo storico) e offre il pulsante *Configura rapporto* (diretto o tramite agenzia). I moduli integrati si agganciano prima per P.IVA senza appropriarsi dei fornitori ARERA/utente: l'aggiornamento ufficiale non sovrascrive mai moduli, agenzie o mandati, ma segnala le divergenze con *Applica da ARERA* e *Spegni avviso* (che si riapre da solo se la fonte cambia di nuovo). A richiesta l'elenco mostra anche le offerte attive di ogni venditore (luce, gas e dual) con sito e telefono, dai dati aperti del Portale Offerte, e si può filtrare su *Con offerte attive*: si scaricano circa 40 MB da ilportaleofferte.it solo premendo il pulsante.

**Partita IVA sul VIES**: *Verifica sul VIES* chiede alla Commissione europea se la partita IVA è attiva e a chi è intestata. Parte solo premendo il pulsante e invia solo il numero. Nel VIES ci sono solo le partite IVA abilitate agli scambi con l'estero: se una manca può essere valida lo stesso.

**Forniture**: la matita accanto a un POD/PDR modifica codice, distributore (menu a tendina dei distributori italiani luce/gas con campo manuale), indirizzo, consumo, potenza, contatore e dati catastali. La fornitura è
all'indirizzo del cliente oppure a un suo indirizzo completo, ed è quello che finisce sui moduli. Luce e gas non si scambiano.
Per la luce, la riga con i dati in più per i moduli mostra anche la potenza impegnata.

**Consumo letto dalla bolletta**: viene proposto solo se copre circa un anno. Nei primi mesi alcune bollette chiamano "annuo" il
consumo dall'inizio della fornitura: in quel caso il campo resta vuoto e si compila a mano.
Se la bolletta divide il consumo per fasce, viene proposto il totale.

**Nomi e tipi prezzo in importazione**: una riga con il solo nome che crea una scheda omonima, anche con le parole in un altro ordine, dà un avviso, mai un blocco.
I prezzi ibridi e fisso/variabile diventano *Mista*; un tipo prezzo non riconosciuto è detto nell'esito e resta nelle note.

**Foto e scansioni**: "Nuovo cliente da bolletta" legge anche foto (JPG, PNG, HEIC, BMP, WEBP, pure girate) e PDF scansionati. La lettura
avviene sul PC, senza servizi online, e può richiedere fino a un minuto. Dei PDF scansionati si leggono le prime 4 pagine; la pagina dice a che punto è la lettura, che si ferma se scegli un altro file o esci. Una foto HEIC si vede accanto ai dati come copia convertita, che non viene salvata. Qualche cifra può essere sbagliata: i dati vanno sempre confrontati con il documento.
Se il documento è di un cliente che c'è già si può allegare alla sua scheda. Si carica prima il file: la lettura propone il **tipo di documento** se riconosce una bolletta o una carta d'identità, altrimenti va scelto dal menu a tendina prima di salvare (con testo libero opzionale per il nome file). Il file si archivia in forma standard (`PREFISSO_STANDARD[ - testo opzionale].ext`).

**Dati tecnici letti dalla bolletta**: tensione, fasi, opzione oraria e categoria d'uso del gas (C1, C2, C3…) vengono proposti solo se la
bolletta li riporta per intero. "BT" senza i volt, o un uso del gas tagliato, resta da scegliere a mano.

**Dati mancanti e validazioni autorevoli**: clienti, forniture, pratiche, PDA e schede raccolta dati si salvano anche incompleti. Prima Wattly elenca ciò che manca e chiede
conferma; la scheda continua a segnalarlo. Ogni campo con validazione mostra sempre lo stato visivo (**spunta verde** se valido, **croce rossa** e bordo/sfondo evidenziati se errato, la scritta *Obbligatorio* se manca) con un riepilogo rapido in cima alla scheda e un indicatore su *Altri dati* se contiene errori. I controlli autorevoli offline comprendono **IBAN** con **CIN italiano ABI** e MOD-97, **codice fiscale** con data reale di calendario, codice **Belfiore** e coerenza con luogo di nascita, **CAP ↔ Provincia** sulle 107 province italiane, **Comune ↔ Provincia ISTAT** (`POST /api/utils/validate-places`), **POD** con prefisso distributore ARERA, **PDR** (14 cifre, prefisso non `0000`), **REMI**, profilo gas, **REA**, **ATECO**, **SDI**, **PEC** (esclusi domini email ordinari), formato e scadenze documento (inclusa visura camerale oltre 6 mesi) e verifica **VIES** online su clic. Restano bloccati i codici sbagliati e i clienti doppi, con validazioni coerenti per privati, aziende e condomini e consensi obbligatori evidenziati. Una pratica richiede sempre cliente e fornitore; *Nuova pratica* e *Modifica* usano lo stesso modulo: fornitura e operazione, mandato con fornitore e offerta (CTE dall'archivio filtrata per fornitore o PDF dal PC, con la copia allegata alla pratica), controllo delle regole, firma e stato; provvigioni, documenti consegnati e penali si aprono quando servono. In Anagrafica il pulsante **Salva** compare solo quando ci sono modifiche da salvare.
Con l'addebito su un conto di un'altra persona, Anagrafica, Scheda raccolta dati in-app, PDF compilabili v3 e PDA gestiscono tutti i dati dell'*intestatario C/C diverso* (anagrafica, indirizzo, documento d'identità, eventuale cointestatario e tipo allegato dedicato).

**CTE, PDA e modulistica**: tutti gli allegati si aprono sempre dentro Wattly in un **modale dedicato e ridimensionabile**, basato localmente su `pdfjs-dist` (worker offline) per PDF e immagini (incluse foto HEIC, PDA, CTE, piani provvigionali e modelli PDF vuoti) e con scheda riepilogativa e comandi di apertura/scaricamento per i formati non anteprimabili. La **rotella scorre** la pagina e **`Ctrl` + rotella esegue lo zoom**, insieme a navigazione tra allegati (precedente/successivo), paginazione PDF, preset zoom, rotazione di 90°, pan sulle immagini, copia, salva, stampa, ingrandisci/ripristina e originale sul web. PDA e CTE precompilate si possono modificare direttamente in anteprima (campi AcroForm, anche sulle PDA overlay, pseudo-spunte cliccabili e annotazioni o riquadri *Copri e riscrivi* su PDF piatti; su una pagina girata restano dove e nel verso in cui si vedono) per salvarle nel gestionale o scaricare la copia modificata (*Scarica modificato*). Dalle anteprime di PDF e immagini il testo nativo dei PDF è selezionabile e **Leggi testo** avvia un **OCR locale offline** (Windows OCR su Windows con fallback automatico a Tesseract) con testo selezionabile sovrapposto e chip di copia rapida per CF, P.IVA, POD, PDR, IBAN, contatti e date; con **Affianca** l'anteprima si aggancia di lato senza bloccare la scheda, così si trascrive senza chiuderla. Anteprime, compositore PDF e *Nuovo cliente da bolletta* hanno il pulsante **Screenshot** integrato (anche sopra i modali aperti). Dagli allegati del cliente o dalla pratica, **Crea PDF unico** unisce PDF e immagini in un modale ampio con anteprime nitide e ridimensionabili (*Media*, *Grande*, *Molto grande*), caricamento progressivo, riordino (pulsanti e drag-and-drop), rotazione di 90°, selezione rapida di inclusione/esclusione, rimozione delle singole pagine (un allegato con tutte le pagine tolte resta fuori) e ispettore ad alta risoluzione, salvando nella scheda cliente e/o esportando. Le CTE si allegano manualmente o dai moduli scaricati e seguono lo stesso ciclo delle PDA (`CTE_PRECOMPILATA` → scaricamento per firma → `CTE_FIRMATA`), conservando la copia storica per pratica. I documenti in attesa di firma (`PDA_PRECOMPILATA`, `CTE_PRECOMPILATA`, `MODULO_UNIVERSALE_PDF`) mostrano l'etichetta *Da firmare* e il pulsante **Importa firmato** (con sostituzione automatica quando si carica la copia firmata sulla stessa pratica): la bozza non firmata esce dall'elenco attivo e resta recuperabile su disco in `data/uploads/_eliminati`.
Excel e Word si scaricano soltanto. Accanto al fornitore compare il suo **logo**: quello del connettore del portale, se
c'è; altrimenti quello scelto dal sito del fornitore (*Prendi dal sito*, nella pagina del fornitore); altrimenti quello caricato a mano. Per usare il proprio si toglie quello
automatico. Senza logo si vedono le iniziali. I loghi appartengono ai rispettivi titolari: restano nei dati dell'installazione e non fanno parte di questo repository.

**Disponibili e Storico**: in *Documenti e CTE* restano tra i *Disponibili* solo i documenti che si possono usare. Una CTE con la scadenza passata e un documento ritirato dal fornitore vanno da soli nello *Storico*, con il motivo: si aprono e si scaricano, ma non si scelgono più altrove. Niente viene eliminato, e un documento pubblicato di nuovo torna disponibile da solo.
Una PDA precompilata si basa su un documento del fornitore. Se quel documento è cambiato o è stato ritirato, la PDA non si può scegliere né compilare finché il suo modello non viene aggiornato: *Moduli da compilare* dice quali e perché.
Se è stato ritirato il documento da cui vengono le zone di vendita, Wattly usa ancora quelle zone e la pagina del fornitore mostra *Comuni e REMI da ricontrollare*.

**Da completare**: il menu mostra quante cose sono sbagliate. C'è una riga per cliente con tutto ciò che va sistemato; ogni problema apre la linguetta giusta del cliente. *Va bene così* toglie quel problema dall'elenco, e torna a vedersi se
il dato cambia ed è ancora sbagliato. Lo stesso avviso compare nella scheda cliente. Alle forniture passate lette da una bolletta non si chiedono mandato e data firma.
Una pratica nuova salvata senza data firma resta senza data e compare qui.
Un consenso privacy spuntato compare qui finché tra gli allegati non c'è un *Contratto firmato* o una *Privacy firmata*, che si carica in Anagrafica accanto ai consensi. La Scheda raccolta dati non basta, perché può non essere firmata. Il consenso salvato non viene cambiato.
Ogni voce ha il suo tipo, che è anche un filtro: *Campo errato* (con il valore scritto), *Campo mancante*, *Allegato mancante* e *Da verificare* (doppioni, contratti scaduti, indirizzi non trovati sulla mappa). Se più voci di fila di un cliente hanno lo stesso tipo, è scritto solo sulla prima. Anche la mancanza di **allegati obbligatori** comporta una mancata validazione, **solo dove necessario il documento**: copia del documento d'identità (quando sono compilati i dati del documento o esistono pratiche attive), *Visura camerale* (solo aziende), *Nomina amministratore* (solo condomini con amministratore), *Privacy firmata* / *Contratto firmato* (se il consenso privacy è spuntato), *Documento intestatario C/C diverso* (solo con conto terzo e pagamento SDD), *Permesso di soggiorno* (solo se indicato o cittadinanza extra-UE), *Delega / titolo immobile* (solo se firma un delegato), *Bolletta* della fornitura (se ha codice e non è sola prima attivazione; valida anche una bolletta luce o gas dello stesso tipo caricata sul cliente senza fornitura collegata) e *Contratto firmato* della pratica (escluse bozze, KO, superate, chiuse e storico da bolletta).

**Indirizzi**: nel campo della via compaiono mentre si scrive gli indirizzi già presenti in Wattly; **Cerca** o Invio chiede a OpenStreetMap e la proposta scelta compila tutto.
Se non si trova, si scrive a mano. La ricerca a ogni lettera non c'è perché le regole di OpenStreetMap la vietano.

**Mappa**: si apre su tutti i punti; anche l'icona accanto a un indirizzo lo mostra su una mappa ([Leaflet](https://leafletjs.com), © OpenStreetMap contributors). A OpenStreetMap si invia solo
l'indirizzo, mai i campi con nome e codici del cliente (un nome dopo una virgola nella via viene tolto, ma è meglio non scriverne), e la posizione trovata resta salvata. L'**aggiornamento veloce** cerca gli indirizzi nuovi e quelli non esatti fermi da oltre 30 giorni; il **completo** li ricontrolla tutti. Partono, uno al secondo, solo dopo la conferma.
Il colore distingue privati, aziende e condomini; pieno è il civico, chiaro la sola via, vuoto il solo comune; il numero dice quanti indirizzi stanno nello stesso punto. Se una fornitura non ha un indirizzo suo, il riquadro del punto dice che è quello della residenza o della sede del cliente. Il civico si trova solo dove OpenStreetMap lo conosce.
Con *Sposta il segno* si mette il punto a mano, e nessuna ricerca lo cambia più. Gli indirizzi non trovati con esattezza sono in *Da completare*. Anche le immagini della mappa arrivano da OpenStreetMap. Si spegne tutto in **Impostazioni → Azienda**.

**Consenso prima di proporre**: se un cliente privato non ha il consenso marketing, *Chiama* e i messaggi *Proposta* e *Memo scadenza* per WhatsApp o Telegram mostrano prima un avviso, che si può superare: per luce e gas la legge limita le proposte per telefono o messaggio ai consumatori (art. 51, comma 8-bis, del Codice del consumo). Nella scheda, sotto *Consensi firmati*, si annotano data, origine e (se serve) fornitore del consenso; togliendo il consenso questi dati restano scritti, ma non valgono.

**Contattare i clienti**: *Chiama*, *WhatsApp* e *Mail* sono icone nella scheda, nell'elenco clienti, in *Oggi* e in *Scadenze*; *Telegram* si sceglie nella finestra del messaggio, che si apre da *WhatsApp*. Senza cellulare, *Chiama* usa il telefono fisso o aziendale; *WhatsApp* e *Telegram* chiedono un cellulare. Le ricerche trovano un cliente anche dal telefono fisso, aziendale o del rappresentante, con o senza spazi e prefisso +39; servono almeno sei cifre. Il messaggio
(proposta, memo scadenza, documenti mancanti o testo libero) si apre già scritto e si può modificare; i file si scaricano e si allegano a mano.
Un testo modificato non si sostituisce senza conferma, e il pannello chiede prima di chiudersi se non è stato copiato con *Copia testo*. Wattly non invia nulla da solo; dopo l'apertura chiede se registrare il contatto in cronologia, e prima di chiudersi con qualcosa di scritto e non registrato lo domanda. Il contatto ha un esito (*Non risponde*, *Da richiamare*, *Interessato*, *Non interessato*) e, se serve, il giorno in cui richiamare: fino ad allora il cliente non è tra quelli da ricontattare in *Oggi*, salvo le forniture già scadute, e quel giorno compare in *Richiami*, dove si segna come fatto. Ogni cliente ha un solo richiamo aperto: uno nuovo lo sostituisce, e *Note e cronologia* li riporta.

**Più mandati e portali**: con almeno due provenienze, in alto compare il selettore: tutti, un'agenzia, *Fornitori diretti*, un portale senza agenzia o
*Senza mandato*. Filtra Oggi, pratiche, *Provvigioni*, modulistica ed esportazione delle pratiche, e resta ricordato. I clienti si vedono sempre tutti, e *Fornitori e agenzie → Agenzie* mostra sempre tutto. La somma delle voci è uguale al totale. Se due agenzie usano lo stesso portale, le righe non collegate a una pratica, i documenti e i piani scaricati vanno alla prima agenzia attiva; le altre righe seguono il mandato della pratica.

**Storni e recessi**: ripensamento, recesso, annullato, annullamento, cessato e disdetto contano come KO, mai tra gli importi in arrivo. Uno storno (anche «Pagato - stornato») è una cifra a parte, con importo e data: Wattly la scrive quando una pratica pagata diventa KO, e si corregge o si toglie in *Modifica pratica*. Conta solo la parte ripresa: con 70 € pagati e 30 € stornati restano 40 € tra le pagate, anche in *Pratiche* e nelle esportazioni; senza un importo è stornato tutto il pagato. In una pratica luce e gas letta dal portale ogni fornitura conta da sé: stornata la luce, il gas resta pagato. In un file di stati, l'importo di una riga stornata è la parte ripresa. Uno stato che non si riconosce conta in lavorazione, e *Provvigioni* lo segnala.

**Ripensamento**: in ogni pratica si sceglie il *Tipo di contatto* (con voci esplicite sui giorni di ripensamento, tooltip ⓘ e nota esplicativa sotto al campo), e Wattly mostra fino a quando il cliente privato può ripensarci: 14 giorni dalla firma con una visita chiesta da lui o a distanza, 30 con una visita non chiesta,
nessun termine in ufficio o negozio e per aziende e condomini. Se il tipo di contatto manca valgono 30 giorni, *da confermare*. Se l'ultimo giorno è sabato, domenica o un festivo nazionale (il santo patrono non conta), il termine passa al giorno lavorativo successivo. Il termine non compare per bozze, KO e pratiche senza data firma. La *Richiesta di esecuzione anticipata* non toglie il diritto.
Le pratiche nuove partono da ciò che è scritto nella scheda cliente; la PDA e la *Scheda raccolta dati* di una pratica usano i valori della pratica.
Importando un modulo compilato, o generando il PDF con «Aggiorna scheda cliente» (senza pratica), su un cliente che ha già tipo di contatto o esecuzione anticipata diversi, Wattly mostra i due valori: senza una scelta la scheda resta com'è.
Nella pratica si annota anche quando sono state consegnate la *Scheda sintetica* (prima di concludere il contratto) e la copia del contratto firmato (al cliente domestico): l'obbligo è di chi vende, Wattly registra soltanto, e la scheda si può allegare con il suo tipo, anche dalla colonna *Contratto* della pratica.

**Provvigioni senza portale**: per i mandati diretti e le agenzie senza portale gli importi concordati si scrivono in
*Provvigioni → Piani*, sotto *Piani scritti a mano* (per fornitore e, se serve, offerta, livello, tipo cliente, fornitura e periodo). La colonna Agenzia è nascosta all'inizio: si aggiunge da *Colonne*.
Nelle nuove pratiche la provvigione attesa lasciata vuota si riempie da lì, con l'importo più preciso valido alla data di
stipula; *Applica alle pratiche senza importo* completa quelle già inserite, senza toccare importi già scritti.
Il **livello provvigionale** dell'agente (es. 4,5) si scrive nel mandato, uguale per tutti i fornitori o diverso per ognuno, con il giorno da cui vale:
conta quello in vigore alla data di stipula, e cambiarlo non modifica le pratiche già inserite. Un importo senza livello vale per tutti.
*Copia da un altro mandato* riporta gli importi di un piano, saltando quelli già presenti e i fornitori che il mandato di arrivo non ha.
Gli importi servono a seguire le pratiche: Wattly non calcola ritenute, contributi Enasarco o tasse e non prepara documenti per la dichiarazione dei redditi.

**Verifica delle regole**: il documento d'identità vale fino al giorno della scadenza compreso; per aziende e condomini conta quello di chi li rappresenta.
Se il fornitore chiede una bolletta recente, la data si legge dai PDF allegati alla fornitura e una troppo vecchia dà un avviso, mai un blocco.
Con foto, scansioni o date che non si trovano, la verifica chiede di guardarla a mano.
Valgono le regole e le zone dell'agenzia del mandato scelto; senza mandato, quelle dell'unica agenzia (o del mandato diretto) con cui l'agente vende il fornitore, altrimenti quelle del fornitore, con un avviso se per lui cambia qualcosa.

Le tabelle mostrano la **numerazione progressiva dei record (`#`)** sia su desktop sia nelle schede su telefono (come anche le card delle forniture), e si ordinano cliccando le intestazioni; **Esporta questa vista** scarica in Excel o CSV le righe filtrate con le colonne che si vedono; ogni riga ha la sua **casella di selezione** (non in *Crediti* e nel *Riepilogo* provvigioni): una barra dice quante righe sono scelte, con **Esporta selezionati** (Excel o CSV) e **Annulla selezione**, più le azioni dell'elenco: *Clienti* copia recapiti o elimina (con conferma); *Pratiche → Scadenze* collega o scollega dal mandato; *Allegati* del cliente e *Documenti e CTE* eliminano; *Clienti → Da completare* segna «Va bene così» o rimette in elenco. Le righe scelte che un filtro o un ricaricamento tolgono escono dalla selezione; nelle principali il pulsante **Colonne** sceglie cosa mostrare e
la scelta viene ricordata per ogni utente (in *Scadenze* lo stato all'inizio è nascosto). Su telefono le righe diventano schede, con il menu **Ordina per** al posto delle intestazioni. In *Scadenze* e *Elenco*
**Modifica** apre un pannello laterale per le modifiche rapide, senza perdere l'elenco.

In **Portali → Accessi ai portali** ogni portale mostra stato, ultimo e prossimo aggiornamento, una **console attività sempre visibile** (avanzamento in tempo reale o log dell'ultima esecuzione, con *Copia log*) e ha il suo pulsante
**Aggiorna ora**, che legge pratiche, piani e anche CTE e documenti. Se l'agente salva la password, il portale si aggiorna anche da solo una volta al giorno, dall'ora scelta per quel
portale in *Impostazioni → Moduli* (predefinita 06:00); se a quell'ora il server è spento, l'aggiornamento parte appena si riaccende.

## Sincronizzazione con il portale del mandante

Richiede un [modulo](#moduli) con il **connettore** per quel tipo di portale: il progetto pubblico non ne contiene.
Senza connettore l'app funziona con i dati inseriti a mano o importati da Excel/CSV.

L'accesso al gestionale e l'accesso al portale sono separati:

1. l'agente entra nel gestionale con il proprio utente locale;
2. in **Portali → Accessi ai portali** inserisce le proprie credenziali del portale: vengono verificate
   subito e, se l'agente lo sceglie, salvate **cifrate** (AES-256-GCM, chiave in `data/.secret.key`
   oppure nella variabile d'ambiente `APP_SECRET`). Se il portale passa a un altro sito le password salvate si cancellano:
   ogni agente controlla il nuovo indirizzo e riscrive la sua;
3. ogni sincronizzazione accede al portale con una sessione isolata e scarica:
   - **pratiche**: export Excel dei report contratti (stato, esito partner, KO, provvigione, data pagamento).
     Ogni riga è conservata con lo storico degli stati; le pratiche interne collegate (per codice contratto,
     POD/PDR, codice fiscale) ricevono solo i campi di competenza del portale, l'anagrafica e lo storico
     importato non vengono modificati; le pratiche presenti solo sul portale creano cliente e pratica;
   - **piani provvigionali**: tabella importi per mandante e PDF, solo per l'energia: i piani di telefonia e intrattenimento si saltano e quelli già scaricati non si mostrano più. Se il portale non elenca nessun mandante o la sessione scade, i piani già scaricati restano;
   - **modulistica e CTE**: le cartelle condivise dei mandanti pubblicate sul portale; vengono scaricati
     solo i file nuovi o modificati nell'archivio interno (`data/modulistica`), quelli non più pubblicati
     passano allo *Storico*. Se una cartella non si riesce a leggere, i suoi documenti restano dove sono. Le tabelle di vendibilità territoriale e REMI dei mandanti che le
     pubblicano si aggiornano di conseguenza. I documenti si possono anche caricare a mano: il fornitore si
     sceglie dal catalogo fornitori (*Fornitori e agenzie → Fornitori*).

Come si leggono le righe del portale:

- *Non pagato*, *mai pagato* e *impagato* contano come *in lavorazione*, non come pagate; le righe di sola domiciliazione (*Pay* o *RID*) seguono la stessa regola in tutti gli elenchi e i totali.
- Un motivo KO scritto a mano resta: quello del portale si legge nell'esito.
- Una pratica eliminata in Wattly non torna con l'aggiornamento successivo: la sua riga resta in *Pratiche dal portale*. Se si elimina l'intero cliente, invece, può tornare: la conferma lo dice.
- Telefonia, SDD e servizi restano solo in *Pratiche dal portale*, senza creare pratiche.
- Se manca il file di una pagina, il portale risulta *Aggiornato con avvisi* e l'errore dice quale; il resto si aggiorna. Una riga nuova con il codice di una pratica di quella pagina aspetta il primo aggiornamento completo: può essere la stessa con il POD/PDR corretto.
- Se un cliente passa a un altro agente, la riga del vecchio agente resta nel suo storico ma non cambia più la pratica. Nei totali di chi vede tutti i clienti la pratica conta una volta, con la riga dell'agente che la segue oggi (in una pratica luce e gas, per ognuna delle due). *Pratiche dal portale* elenca anche le altre righe, quelle dell'agente di prima e quelle con un codice poi sostituito: hanno l'etichetta *Non contata* con il motivo, si ritrovano nel gruppo *Non contate* e non entrano nei numeri dei gruppi, uguali così a quelli di *Oggi*; il filtro per stato elenca solo le righe che contano. Il vecchio agente continua a vedere nelle sue provvigioni la propria riga, anche se la pratica è poi stornata al nuovo, ma non può aprire il cliente. Conviene quindi passare prima il cliente in Wattly: se il portale del nuovo agente viene letto prima, la sua riga resta senza pratica fino alla sua prima lettura dopo il passaggio. Se non è uno storno ed è la sola a corrispondere a una sola pratica dell'altro agente, chi vede tutti i clienti la trova *Da controllare* e nei totali generali vale la regola del punto seguente; altrimenti si somma anche lei.
- Se il nuovo agente ha la stessa fornitura con un altro codice, dopo un cambio di agente può essere la stessa pratica: la riga resta *Da controllare* in *Pratiche dal portale*, senza creare niente. *È la stessa pratica* la collega a quella già in archivio, che tiene il suo codice; *È un'altra pratica* la fa creare al prossimo aggiornamento. Finché non si risponde, nei totali generali il suo importo non si somma a quello della pratica indicata; se quella è KO, stornata o senza importo, conta la riga. Oltre 60 giorni di distanza fra le date è sempre un'altra pratica.
- Se nel file manca una colonna, il valore già salvato resta; una cella vuota invece lo svuota. Senza la colonna dello stato non cambia nessuno stato; senza una colonna che identifica la riga (codice, data, nome, tipo, gestore, POD/PDR) il file è rifiutato.

Percorsi delle pagine e sezioni della modulistica sono facoltativi per ciascun portale (*Impostazioni → Moduli*, nella scheda del modulo): un campo vuoto usa il valore del connettore, *Tutte le sezioni della modulistica* le scarica tutte.

La sincronizzazione **legge soltanto**: non inserisce contratti e non modifica nulla sul portale. Gli accessi con codice di
verifica (2FA) non sono supportati.

**Da dove viene un portale**: solo da un modulo acceso, con il suo nome e il suo indirizzo; se il modulo non li porta, si scrivono nella sua scheda. Non si creano portali a mano.

**Altri portali e CRM**: il loro indirizzo si scrive in *Sito web* dell'agenzia, e si apre nel browser. Wattly non salva la password e non legge dati, quindi provvigioni e stati si inseriscono a mano o [da file](#aggiorna-da-file).

### Aggiorna da file

*Pratiche → Aggiorna da file* (disponibile sia in *Elenco* sia in *Pratiche dal portale*) legge l'Excel o il CSV scaricato a mano da qualsiasi portale quando il modulo non c'è o non funziona.

1. Si sceglie da chi viene il file, un'agenzia o i fornitori diretti, poi il file. Se un modulo acceso legge il file di quel portale, lo fa lui come sempre.
2. Si abbinano le colonne: serve almeno il codice pratica o il POD/PDR, più un dato da aggiornare (stato, esito o motivo KO, provvigione, data pagamento, data attivazione).
3. A ogni stato scritto nel file si abbina uno stato della pratica, o *Non cambiare lo stato*. Colonne e stati si ricordano per quell'agenzia o per i fornitori diretti, per tutti gli utenti: la volta dopo si scelgono solo quelli nuovi.
4. **Simula** mostra cosa cambierebbe, **Aggiorna le pratiche** salva.

Quando il file non lo legge un modulo:

- Non si creano clienti, forniture o pratiche. Una riga senza una pratica certa si elenca con il motivo, e non cambia niente.
- La pratica si cerca per codice, altrimenti per POD/PDR; tra più pratiche o più righe della stessa fornitura decide la data firma. Trovata solo per POD/PDR, una pratica firmata a più di 60 giorni dalla data del file non è considerata la stessa.
- Più righe con lo stesso codice per una pratica: vale quella con la data firma della pratica, altrimenti la prima. Più righe senza niente che le distingua e con dati diversi: nessuna.
- Una pratica in bozza, attiva, scaduta, superata o chiusa tiene il suo stato, e si dice; importi e date si aggiornano.
- Celle vuote e colonne non abbinate non cancellano niente; un motivo KO scritto a mano resta, e una riga KO senza esito non accorcia quello che c'è. Il codice pratica si aggiunge solo se manca.
- Se cambia la data di attivazione, la scadenza calcolata la segue; quella scritta a mano resta, e un'attivazione successiva non si salva.
- Ogni pratica cambiata ha una riga in cronologia con il nome del file. Lo stesso file caricato due volte con le stesse scelte la seconda volta non cambia niente.
- In *Riepilogo* e *Agenzie* vale il dato più recente, senza contare due volte una pratica. Con il modulo che legge il portale spento contano anche le pratiche che il portale non elenca; una pratica aggiornata da file (stato, provvigione o data di pagamento) dopo l'ultima lettura del portale conta con i dati del file, fino alla lettura successiva. Il confronto con la dashboard del portale usa sempre e solo i dati letti dal portale.

## Moduli

Tutto ciò che riguarda un'agenzia, un fornitore o un portale specifico sta fuori dal progetto pubblico, nei **moduli**. Un modulo può portare fornitori con le loro
regole, modelli PDA, indizi per leggere le bollette, il controllo delle zone di vendita e il connettore di un portale. Senza moduli il catalogo fornitori parte vuoto.

**Installare o aggiornare**: copiare la cartella del modulo in `data/moduli` (`%LOCALAPPDATA%\Wattly\data\moduli` nella versione installata), poi in **Impostazioni → Moduli**
accenderlo e riavviare Wattly. La pagina mostra la cartella esatta, che cosa porta ogni modulo e, se non si può usare, perché. Un modulo nuovo è sempre spento; uno già
acceso resta acceso quando si sostituisce la sua cartella. La pagina la vede solo chi gestisce le impostazioni. In alternativa un Amministratore importa un file preso da *Esporta*, vedi sotto.
**Un modulo è un programma che gira su questo PC e può leggere e cambiare tutti i dati: usare solo moduli di persone fidate.**

- **Più moduli** lavorano insieme. Le regole e le zone di un modulo valgono per le agenzie collegate al suo portale; finché nessuna è collegata valgono per tutti, e collegando la prima agenzia le eventuali regole scritte a mano sul fornitore restano come eccezioni di quell'agenzia. Se due portano lo stesso fornitore, ogni agenzia segue il suo. Se due leggono lo
  stesso tipo di portale o hanno una PDA con lo stesso id, resta fuori quello acceso dopo.
- **Regole**: ciò che si cambia a mano resta quando il modulo si aggiorna; le altre voci seguono la versione nuova. Un fornitore aggiunto a mano prende le regole del modulo solo se non ne sono mai state scritte. La pagina del fornitore mostra le voci diverse dal modulo
  e le riporta al suo valore una per volta. Un fornitore eliminato non torna.
- **Spento**: il suo portale e i suoi fornitori, con regole, CTE e PDA, non si vedono e non si cambiano; si fermano indizi per le bollette, controllo delle zone e aggiornamento del portale. I dati restano salvati e tornano riaccendendolo. Clienti, pratiche e provvigioni si vedono sempre, con ciò che è inserito a mano.
- **Esporta** (solo gli Amministratori): un file `.wattly-modulo` con il programma del modulo e, a scelta, regole e fornitori con i loghi, CTE e documenti, impostazioni e piani del portale, pratiche lette dal portale e il proprio accesso al portale, mai quello dei colleghi. Una password cifra tutto il file, ed è obbligatoria per metterci l'accesso: se si perde, il file non si apre più. Senza, chi ha il file lo può leggere.
- **Importa modulo** (solo gli Amministratori, con la propria password): legge un file `.wattly-modulo`, lo controlla tutto e mostra che cosa entra prima di scrivere. Per le voci diverse si tengono le proprie o quelle del file; righe, piani e accessi al portale vanno agli agenti scelti (mai assegnati silenziosamente all'Amministratore). Documenti e PDF dei piani vengono salvati direttamente nell'alberatura pulita delle cartelle, ed eventuali vecchie cartelle `importati_<hash>` vengono riordinate automaticamente all'avvio. Ogni riga del portale ritrova la sua pratica dal codice, altrimenti dalla stessa fornitura e dallo stesso giorno; se il dubbio resta, la riga entra senza pratica. Non crea agenzie, utenti, clienti o pratiche. Prima fa una copia di sicurezza; se qualcosa va storto, o Wattly si chiude a metà, resta tutto com'era. Un modulo nuovo resta spento. Wattly controlla che il file sia intatto, non chi l'ha scritto.
- **Elimina** (solo gli Amministratori, con la propria password), su un modulo spento dopo aver riavviato: toglie il programma e i suoi dati, cioè portali con gli accessi di tutti, pratiche lette e piani, CTE e documenti, fornitori con regole e zone. Prima mostra quantità e totali delle provvigioni che cambiano, e fa una copia di sicurezza. Restano clienti, pratiche con i loro importi, agenzie e mandati; un fornitore usato da qualcuno resta e diventa di chi usa Wattly. Restano anche i modelli PDA nominati da un altro modulo, pure se spento. Per rimettere tutto serve prima un file di **Esporta**.
- **Un modulo rotto** non ferma Wattly: resta fuori, con il motivo. Se chiude il programma o impiega più di 10 secondi a caricarsi, viene spento.
- **Se Wattly si interrompe poco dopo l'avvio** (si chiude da solo, o non risponde più e bisogna terminarlo), al riavvio spegne un modulo: quello che l'ha chiuso, se si può sapere, altrimenti
  l'ultimo acceso tra quelli che non hanno ancora funzionato per due minuti. Quelli che nella stessa versione hanno già funzionato si spengono solo se succede due volte di fila. Chiudere Wattly normalmente, anche subito dopo averlo aperto, non spegne niente.
- **Solo file veri**: una cartella che è un collegamento a un'altra, o ne contiene, non si può usare, perché le copie di sicurezza non la salverebbero.
- `WATTLY_NO_PRIVATE=1` li lascia tutti fuori, senza cambiare quali sono accesi.

Come si scrive un modulo: [CONTRIBUTING.md](CONTRIBUTING.md#modules) e la guida scaricabile direttamente da **Impostazioni → Moduli** ([docs/guida-moduli-personalizzabili.md](docs/guida-moduli-personalizzabili.md)).

Riallineamento mensile quando i fornitori cambiano PDA, CTE o regole: [docs/riallineamento-mensile.md](docs/riallineamento-mensile.md).

Un'installazione può tenere anche i sorgenti dei propri moduli in `server/src/private/`, verifiche private in `tests/private/` e note in `docs/private/`, esclusi da Git e dalla compilazione: Wattly carica solo i moduli pronti in `data/moduli`. `npm run verifica` esegue anche i passi elencati in
`tests/private/steps.mjs`, se esiste. `npm run lint` salta le cartelle private: per controllarle aggiungere lì un passo che esegue Oxlint con `--no-ignore`.

## Dati

Tutto ciò che l'app usa è in `data/`, o in `%LOCALAPPDATA%\Wattly\data` nella versione installata:

- `wattly.db` — database SQLite (clienti, forniture, pratiche, storico, utenti, impostazioni);
- `uploads/` — documenti dei clienti;
- `modulistica/` — archivio CTE e modulistica dei mandanti;
- `portale/` — export pratiche e PDF provvigioni scaricati dai portali;
- `templates/` — modelli PDF;
- `moduli/` — i [moduli](#moduli) installati;
- `.secret.key` — chiave di cifratura delle password dei portali (**includerla nei backup**: senza di essa
  gli agenti devono reinserire la password del portale).

Le copie di sicurezza sono descritte sopra (*Copie di sicurezza e ripristino*). In data/ ci sono anche logs/ (registro del server), https/ (certificato, se attivato) e copie_aggiornamento/ (il database prima degli ultimi 3 aggiornamenti).

## Comandi (da questa cartella)

- `npm run prepara` — installa le dipendenze e ricompila solo se qualcosa è cambiato, compresa la versione (lo fa già `avvia_app.bat`).
- `npm run aggiorna` — ricompila tutto in ogni caso. Chiudere prima Wattly: i due comandi si fermano se la sua porta è in uso. Si ferma anche `npm run build`: per compilare una copia mentre Wattly gira da un'altra cartella, indicare un'altra porta (`PORT=3001`).
- `npm run start` — avvia il server compilato su `0.0.0.0:3000` (porta e indirizzo modificabili con `PORT` e `HOST`).
- `npm run verifica` (dopo `npm install`, una volta sola, e `npm run build`) — **tutte le verifiche**: lint, controllo dei tipi, test di regole e traduzioni, login e isolamento,
  Scheda raccolta dati (PDF andata e ritorno), nuovo cliente da bolletta, sicurezza e copie, avvisi email (con un server di posta finto), import, stati da file, moduli, controlli in inserimento, clienti e pratiche dopo le modifiche, piani provvigionali, avvio dai sorgenti e della versione installata, schermate aperte in un browser vero (Edge o Chrome, senza finestra). Usano solo cartelle temporanee con dati inventati: il database reale
  non viene toccato. Da eseguire dopo ogni modifica al codice. Le prove girano insieme (da dieci a trenta minuti, secondo il PC e quanto è occupato); con `VERIFICA_PARALLELE=1` una alla volta.
- `npm run lint` — solo il controllo del codice con Oxlint: un avviso basta a farlo fallire.
- `npm run test:sicurezza`, `npm run test:import`, `npm run test:interfaccia` — le singole verifiche. Quella dell'interfaccia si può dividere in più processi insieme: `SOLO_GRUPPI='Colori|Forniture'` sceglie i gruppi, `UI_PORTA` dà a ognuno la sua porta (usa anche quella dopo). A ogni processo vanno dati gruppi diversi: alcuni usano porte fisse.
- `npm run demo` — apre il gestionale con dati inventati su `http://localhost:3100`, in una cartella temporanea cancellata alla chiusura.
- `npm run schermate` — rifà le schermate del README sugli stessi dati inventati, in QHD (2560×1440) e con ogni pagina intera.
- `npm run build-pdf` — rigenera i modelli PDF della scheda raccolta dati con l'intestazione salvata nel gestionale. Di solito non serve:
  all'avvio Wattly riconosce i modelli di una versione precedente e li rigenera da solo.
- `npm run setup` — crea il Setup di Windows e lo ZIP senza installazione dall'ultimo commit, in `setup/` (fuori da Git). Serve Inno Setup 7.1; i dettagli sono in [CONTRIBUTING.md](CONTRIBUTING.md).

### Per chi modifica il codice

- Il codice è sotto Git; `data/`, `backup/` e `documentazione/` sono esclusi (`.gitignore`): le copie di sicurezza
  riguardano i dati, Git il codice. Struttura: `server/` (API e database), `web/` (interfaccia), `shared/` (codice comune),
  `tests/` (verifiche), `scripts/` (preparazione e script Windows in `scripts/windows/`), `desktop/` (finestra della versione installata, dalla 1.5.0), `installer/` (Setup di Windows), `docs/`. Guida per i contributi:
  [CONTRIBUTING.md](CONTRIBUTING.md).
- **Accesso ai dati**: le schermate CRUD usano Drizzle (`server/src/db/schema.ts`); SQL diretto (`sqlite.prepare`)
  per report, aggregazioni, import di massa e operazioni in transazione. Ogni query su clienti, pratiche e allegati
  deve passare dai controlli di `middleware/auth.ts` (`assertClientAccess`, `canAccessAll`, `assert…OfClient`).
  Un testo cercato dall'utente usa `LIKE_TEXT` e `likeContains` (`db/like.ts`), così `%` e `_` valgono come sé stessi; più scritture che devono riuscire insieme vanno in `inTransaction` (`db/connection.ts`), che non si annida e non aspetta: dentro si usano `runNow` per scrivere e `rowsNow` per leggere.
  Gli importi scritti a mano si leggono con `toAmount` (`shared/src/amount.ts`), nel server e nell'interfaccia.
- **Utenti e ruoli**: chi può gestire un utente o assegnare un ruolo lo decide `canHandleRole` in `server/src/routes/users.ts`: una nuova azione sugli utenti passa da lì. L'interfaccia nasconde i pulsanti, ma è il server a rifiutare.
- **Prima password**: finché manca, al posto dell'impronta c'è un testo che nessuna password può dare (`SETUP_PENDING` in `server/src/db/init.ts`); chi è su questo PC lo decide `middleware/this-pc.ts` (prove in `server/test/this-pc.test.ts` e `tests/first_setup_e2e.mjs`).
- **Sessioni**: il token sta solo nel cookie, nella tabella `sessions` c'è la sua impronta (`tokenHash` in `middleware/auth.ts`): con una copia del database non si entra al posto di un altro.
- **Database**: lo schema iniziale è in `db/schema-sql.ts`; ogni nuova modifica
  di struttura va aggiunta come versione numerata in `db/versions.ts` e descritta in `schema.ts`
  (il test «schema descritto = schema reale» lo controlla). Chi usa Wattly aggiorna con i propri dati: una migrazione li conserva tutti e
  una versione già pubblicata non si cambia più. Le regole sono in [CONTRIBUTING.md](CONTRIBUTING.md#database-changes).
- **Aggiornamento automatico dei portali**: la regola sta in `config_json.schedule` di ogni portale; chi e quando aggiornare lo decide
  `server/src/services/portals/portal-schedule.ts` (`dueAccounts`); `portal-scheduler.ts` lo chiede a intervalli e avvia il connettore di ogni portale.
- **Avvisi email**: `server/src/services/system/reminders.ts`; le scadenze già segnalate sono nella tabella `deadline_notices`. La password
  cifrata della casella non torna mai all'interfaccia e si toglie se cambiano server, porta, cifratura o utente.
- **Seconda copia dei dati** (prove su dati veri): prima di avviarla spegnere nel suo database copie di sicurezza, aggiornamento dai portali (`auto_sync` a 0 in `portal_accounts`) e
  avvisi email e svuotare la cartella delle copie, altrimenti scrive in quelle vere.
- Il browser parla solo con lo stesso server (nessun CORS); le intestazioni di sicurezza e la gestione degli errori
  sono in `middleware/security.ts`.
- **Il server gira compilato** (`server/dist`): dopo ogni modifica al codice chiudere Wattly, eseguire `npm run prepara`
  e riavviarlo; `npm run verifica` prova il codice ma non lo compila.
- **Da completare**: le regole sono in `shared/src/issues.ts` e `missing-data.ts`, senza testi (prove in `server/test/issues.test.ts`); i testi in `web/src/lib/issues.ts`. Un codice nuovo che non è un campo vuoto va in `KIND`,
  che ne decide il tipo: `issueKind` considera *Campo mancante* ogni codice che non trova lì. Gli allegati li legge `server/src/services/clients/issues.ts`: chi chiama le regole senza quei dati non riceve avvisi sugli allegati.
- **Altri controlli in salvataggio**: pratiche in `services/contracts/contract-checks.ts`, agenzie e fornitori in `services/suppliers/company-checks.ts`, regole dei fornitori con l'elenco di `shared/src/supplier-rule-fields.ts`. Come per i clienti
  si controlla solo ciò che è nuovo o cambiato, così i dati storici restano modificabili. Il server accetta gli stati e le operazioni di `shared/src/contract-values.ts`: uno stato nuovo va aggiunto anche in `web/src/components/records/StatusBadge.tsx`, con il suo testo. Il VIES (`services/clients/vies.ts`) si chiama solo dal pulsante *Verifica sul VIES*, con il solo numero.
- **Affiliazioni** (nell'interfaccia *Agenzie* e *Fornitori diretti*): regole e zone di un fornitore per agenzia o per i *Fornitori diretti* stanno in `affiliation_supplier_rules` (solo le voci che cambiano rispetto al livello sotto) e in `territorial_rules` (`agency_id`, `direct`). Sotto ci sono le regole del modulo del portale dell'agenzia (`supplier_module_rules`; le sue zone hanno `module_id`) e quelle scritte sul fornitore (`suppliers.rules_json`), che un modulo non cambia mai. Quali valgono lo decide solo `server/src/services/suppliers/affiliations.ts` (prove in `server/test/affiliations.test.ts`). Le stesse chiavi (`a:<id>`, `diretti`) valgono per il selettore e per la pagina *Agenzie*: da dove viene ogni riga lo decide solo `server/src/services/clients/data-scope.ts`, i totali `affiliationFigures` in `commissions.ts` (prove in `server/test/data-scope.test.ts`).
- **Controlli d'identità e luoghi autorevoli**: tutti i salvataggi di clienti e forniture passano da `server/src/services/clients/client-identity.ts`;
  gli errori portano `field` (nome del campo del modulo) per mostrare il messaggio sotto il campo. `POST /api/utils/validate-places` verifica offline comuni, province e codici Belfiore (ISTAT / Stati Esteri).
- **Classificazione e nomi standard degli allegati**: `shared/src/media-naming.ts` definisce le 21 categorie (inclusa `NOMINA_AMMINISTRATORE`), la sanitizzazione del testo libero opzionale, il formato `PREFISSO_STANDARD[ - testo opzionale].ext` e la deduplica per cliente (verifiche in `tests/validation_docs_e2e.mjs`).
- **Cartelle**: i servizi del server sono divisi per area in `server/src/services` (`clients`, `contracts`, `suppliers`, `portals`, `documents` per la lettura dei documenti,
  `files` per i file sul disco, `system`); i componenti in `web/src/components` (`ui` per quelli di base, poi `layout`, `address`, `files`, `records`, `steps`, `suppliers`).
- **Moduli e plugin**: `server/src/plugins/index.ts` memorizza in cache le viste derivate (`connectorOf`, `readableAdapters`, `pdaTemplates`, `modulePatterns`, `billHints`) invalidandole automaticamente se `activeModules` cambia, e deduplica in `Set` persistenti gli esiti di `checkZones`; `server/src/plugins/loader.ts` memorizza `programVersion()`; `routes/modules.ts` e `module-remove.ts` riusano una sola scansione (`knownModules(prefetched)`); `module-apply.ts` evita query N+1 sui fornitori e riutilizza gli statement SQLite preparati nell'import `.wattly-modulo` (prove in `server/test/module-optimizations.test.ts`).
- **Interfaccia**: usare i componenti condivisi di `web/src/components/ui` (pulsanti, campi, ricerche, linguette, riquadri numerici),
  non versioni fatte a mano. Finestre e pannelli si basano su `Dialog.tsx` (`<dialog>` nativo). I colori principali (`brand`, `muted`,
  `line`, `field`, `page`, `head`) sono definiti una volta sola in `web/src/index.css`. Un riquadro è un `Card` (o `cardClass`) con
  `CardHeader`; i numeri in cima a una pagina sono una `StatRow`. Un solo pulsante `primary` per vista; rosso e ambra solo per ciò che richiede attenzione. Menu, linguette, titoli, ricerca, rotte e pagina iniziale nascono da un solo elenco, `web/src/lib/site-map.tsx`: una pagina nuova si aggiunge lì e in `PAGES` di `tests/helpers.mjs`, e `server/test/site-map.test.ts` controlla che ogni collegamento porti a un indirizzo dell'elenco. Il titolo è la voce del menu, le sue pagine sono linguette (`TabHub`), uguali su PC e telefono. Conteggio e pulsanti di una pagina vanno accanto al titolo con `HubHeader`. I messaggi fissi sono `Notice` (e `CollapsibleNotice` per gli avvisi richiudibili con corpo leggibile in ogni tema), i filtri di un elenco `FilterBar`, le azioni rare o che eliminano voci di un `Menu` (`MenuItem`). Le testate dei riquadri non hanno icone. Un collegamento di testo fuori da una frase ha `tap-link`: almeno 24 px da cliccare senza alzare la riga. Le spiegazioni vanno in `InfoTip`, la ⓘ accanto al titolo o all'etichetta; errori, avvisi e limiti restano visibili. Una sezione richiudibile (`<details>`) con campi dentro un modulo si apre con `onInvalidCapture`, come in `pages/mandates/supplier-forms.tsx`: altrimenti un valore non valido in una sezione chiusa blocca il salvataggio senza dirlo. Non definire un componente dentro una pagina: i suoi campi
  perderebbero il cursore a ogni lettera. Le pagine con un modulo dichiarano
  `useUnsavedChanges(chiave, modificato, ambito?)` oppure `useFormSnapshot(chiave, valore, { scope, enabled })`
  (confronto con l'ultima versione caricata/salvata, `markSaved()` dopo il salvataggio); con più moduli nella stessa
  pagina si passa anche `label`, il nome mostrato nella domanda di uscita. Gli errori del server indicano il campo (`field`): si mostrano sotto con `fieldErrorOf` e `error` di `Field`. Gli esiti delle azioni sono notifiche (`useToast`); prima di cambiare pagina
  dopo un salvataggio riuscito chiamare la funzione di `useAllowLeave()`. Il router è `createBrowserRouter` (serve a
  bloccare il tasto Indietro), non tornare a `BrowserRouter`.
- **Indirizzi**: una pagina che cambia nome tiene il suo indirizzo (`to` in `site-map.tsx`). Una pagina fatta di riquadri usa `panelsPage` (`components/layout/Panels.tsx`): ogni riquadro ha il suo indirizzo, dopo `#`, e i suoi permessi.
  Una pagina che legge filtri dall'indirizzo prende `linkFilters` in `HubTab`, così un link con filtri vale anche se è già aperta; quando è lei a cambiarli passa `state: OWN_FILTERS`.
- **Date**: un giorno (oggi, una scadenza) si ricava con `localDay` o `localDayOf` di `shared/src/local-day.ts`, mai con `toISOString()`, che è in UTC e dopo mezzanotte dà ancora ieri. Il giorno di un istante salvato (`createdAt`) si mostra con `fmtDayOf`.
- **Primi passi**: le regole sono in `shared/src/first-steps.ts` (prove in `server/test/first-steps.test.ts`), i testi in `web/src/components/steps/FirstSteps.tsx`. Guidano, non bloccano. Il completamento è salvato nel database: la preparazione per tutta l'installazione, la prima pratica per ogni utente. Ricominciano con un database nuovo o quando mancano insieme fornitori e nome dell'organizzazione (preparazione), mandati e clienti (utente).
- **Elenco dei venditori**: `server/src/services/suppliers/supplier-catalog.ts` scarica solo da `https://www.arera.it`, senza seguire rimandi e con un limite di peso, e scrive solo in `supplier_catalog`. Le prove usano file inventati, senza rete (`server/test/supplier-catalog.test.ts`). Le offerte attive le legge `portal-offers.ts`, solo da `https://www.ilportaleofferte.it` e con le stesse cautele, a flusso; scrive solo in `supplier_offers` (`server/test/portal-offers.test.ts`).
- **Esporta questa vista**: `web/src/components/ui/TableExport.tsx`, accanto a `ColumnPicker`, legge le celle come sono scritte; un elenco nuovo non deve aggiungere altro (`only` la limita alle righe scelte).
- **Selezione delle righe**: `useDataTable` tiene `selected`; `DataTable` mostra le caselle e la barra della selezione salvo `selectable={false}`. Una pagina che passa una `selection` sua (Pratiche → Elenco) la mantiene. Le azioni della pagina vanno in `bulkActions={(rows, clear) => …}`; `web/src/lib/bulk.ts` (`runEach`) fa una chiamata per riga e riporta quelle non riuscite.
- **Scrittura dei campi**: `server/src/db/text-case.ts` elenca i campi che seguono l'impostazione `textCase` (incluso `penalties_notes`); un campo anagrafico nuovo va aggiunto lì. All'avvio corregge le righe scritte diversamente, dopo una copia del database, poi trigger temporanei fanno rispettare la scelta a ogni scrittura. Cronologia manuale, contatti manuali e offerte, esiti e motivi KO inseriti o modificati a mano sono formattati al salvataggio dai relativi endpoint; i testi importati da portali e fornitori e i messaggi automatici di sistema restano invariati. Nelle pagine i moduli hanno la classe `campi-scritti` (`come-scritto` per escluderne un campo).
- **Opzioni di aspetto**: le chiavi `ui.*` (`theme`, `accent`, `text`, `density`, `width`, `zebra`, `reduceMotion`) diventano attributi `data-*` di `<html>` in `ui-prefs.ts` (e in `public/theme-boot.js`); i colori e le loro scale stanno in `web/src/theme-prefs.css`. Un colore nuovo vuole lì la sua scala `--wl-*` e un blocco `data-accent`. Le scelte salvate di temi e colori tolti si leggono come la più vicina di oggi (`web/src/lib/look-legacy.ts`).
- **Indirizzi e mappa**: tutte le richieste a OpenStreetMap passano dalla coda di `server/src/services/clients/geocoding.ts`, al massimo una al secondo e mai a ogni lettera. I campi indirizzo usano `AddressSearch`.
  `publicStreet` toglie i nomi dalla via, solo nella richiesta: le posizioni conservate usano la chiave di `placeOf`, che non deve cambiare.
  Le prove usano un servizio finto (`WATTLY_GEOCODER_URL`), mai quello vero. Lo stesso vale per il VIES (`WATTLY_VIES_URL`).
- **Tabelle**: usare `useDataTable` + `DataTable` (ordinamento, colonne, selezione, caricamento, schede su telefono);
  `persistKey` ricorda le scelte dell'utente e non va cambiata. Nelle schede su telefono una colonna il cui valore si capisce da solo prende `card` (`aside`, `inline` o `line`) e perde l'etichetta visibile. Il fornitore di una pratica è una `SupplierCell`, la scelta tra poche voci usa `choiceClass`, il contorno da tastiera è `focus-ring` o `focus-ring-inset`. `DataTable` sta in un riquadro a scorrimento se l'utente lo preferisce
  (`scroll={false}` per le tabelle di poche righe); gli altri elenchi lunghi vanno in `ScrollBox`.
- **Preferenze di aspetto**: `web/src/lib/ui-prefs.ts` (chiavi `ui.*`) mette tema, colore, testo, densità e larghezza pagina (`data-width`) come attributi di `<html>` (all'uscita `clearLook` tiene solo il colore e mette il tema scuro per la pagina di accesso);
  i colori dei temi sono in `web/src/theme-prefs.css` (scuro: le scale Tailwind si rovesciano, i fondi pieni restano scuri; solo i colori già usati, uno nuovo va aggiunto lì). `web/src/components/layout/IdleDimmer.tsx` gestisce l'oscuramento visivo su inattività e si riaccende su `wattly:pc-activity`, inviato da `desktop/finestra.mjs` tramite `powerMonitor.getSystemIdleTime()`; con `ui.idleLock` blocca la sessione (`sessions.locked_at`, `requireAuth` risponde 423, `web/src/lib/session-lock.ts` e `LockView.tsx`). Le schermate di accesso sono in `login-scenes.ts` e `PowerGrid.tsx`. Usare le
  classi di colore di Tailwind e i colori `brand`, `muted`… senza valori scritti a mano, così valgono in tutti i temi. Modifiche rapide in `SidePanel`. Testo minimo 12 px (`text-xs`).
- **Lavori lunghi**: `work()` di `server/src/services/system/jobs.ts` li fa continuare senza la pagina che li ha avviati; la pagina usa `useJobRunner` (`web/src/api/jobs.ts`) e l'elenco è in `JobsMenu.tsx`. Stanno in memoria: un riavvio li perde.
- **Cartelle canoniche e backup profili**: `server/src/services/files/folder-cleanup.ts` definisce i percorsi canonici (`modulistica/<supplier_slug>/<folder_path>/…`, `portale/<portal_slug>/<user_id>/provvigioni/…`) ed esegue `normalizeImportedFolders()` all'avvio. `server/src/services/system/profile-file.ts` definisce ed esporta i file `.wattly-profilo` (stesso contenitore di `module-file.ts`) e `profile-restore.ts` li ripristina.
- **Dati mostrati**: la pagina manda `X-Wattly-Agent` (`web/src/context/AgentViewContext.tsx`). Elenchi e totali usano `viewerOf(req)` e `mandateOwner(req)` di `data-scope.ts`; permessi, singole schede e firme restano di `req.user`.
- **Scheda cliente**: dati comuni in `pages/clients/ClientDetailPage.tsx`, una linguetta per file in `pages/clients/`; quelle con un modulo
  restano montate (nascoste con `hidden`), così ciò che si è scritto non si perde cambiando linguetta.
- **PDF**: Scheda raccolta dati in `server/src/pdf/` (`scheda-to-client.ts` dal modulo alla scheda, `scheda-prefill.ts` il contrario:
  un campo nuovo va in entrambi, nel modello `build-moduli-v3.mjs`, in `PdfUniversalPage.tsx` e in `tests/pdf_forms_e2e.mjs`); i modelli PDA dei fornitori arrivano dai moduli (parti comuni in `server/src/pda/templates/`).
  I testi con caratteri fuori da ASCII e lettere accentate (`’`, `€`…) si scrivono in UTF-16 (`shared/src/pdf-filler.ts`): i lettori PDF non usano Windows-1252. Un uso del gas senza casella nel modulo resta com'era quando si salva.
  Un modello (`pda-types.ts`) riempie i campi del PDF (`acroform`) o scrive a coordinate (`overlay`). Le scelte già segnate nel PDF vuoto
  vanno in `clearFields`; `fit` riduce il testo che non sta nel campo. Una casella si segna solo se il dato è nella scheda.
- **Provvigioni**: `commission_plans` contiene i piani del portale, `mandate_plans` quelli inseriti a mano
  (`server/src/services/contracts/mandate-plans.ts`, solo mandati senza portale). I totali si calcolano solo in
  `server/src/services/contracts/commissions.ts`, usato da *Riepilogo* e *Agenzie*: righe del portale, pratiche dei mandati senza portale (o di un portale che nessun modulo acceso legge) e pratiche senza mandato con un importo scritto a mano; una pratica cambiata da file dopo la lettura delle sue righe del portale le sostituisce.
  Non sommare gli importi dalla tabella `contracts`: mancherebbero le righe del portale senza pratica (es. domiciliazioni).
- **Caricamenti e scaricamenti**: ogni `multer(...)` vuole `defParamCharset: 'utf8'`, altrimenti i nomi dei file con accenti si storpiano.
  `res.download` su un percorso assoluto vuole `{ dotfiles: 'allow' }`: Express 5 rifiuta i percorsi con una cartella che inizia con un punto.
  Nelle pagine un file si scarica con `useDownload`, che avvisa se non riesce. Dopo un salvataggio l'elenco si rilegge fuori dal `try` del salvataggio: una rilettura fallita non deve sembrare un salvataggio fallito.
  I permessi si controllano prima di scrivere sul disco (per gli allegati `clientId` va inviato prima dei file) e il file si toglie se il salvataggio è rifiutato. Un file salvato si invia con
  `sendStoredFile` (`services/files/stored-files.ts`), che risponde con un errore se non si legge. Le date scritte in un modulo passano da `dayOrNull` (`services/documents/form-dates.ts`).
- **Lint**: Oxlint con le regole basate sui tipi (`.oxlintrc.json`); il codice inutilizzato è un errore di TypeScript. Un'eccezione voluta si scrive sulla riga con il motivo
  (`// eslint-disable-line regola -- motivo`); una promessa non attesa di proposito si segna con `void`.
- **Caricamento dei dati**: se una pagina non riesce a caricarli mostra `LoadError` con «Riprova», mai un'attesa senza fine o i risultati di prima.
  Un elenco che si ricarica mentre si scrive ignora la risposta di una ricerca precedente: `useLatest` (`web/src/lib/useLatest.ts`) o una variabile `stale` nello `useEffect`.
- **Testi**: i testi dell'interfaccia e i messaggi del server si scrivono in italiano. Nell'interfaccia si usa
  `tr('…', { nome })` (`web/src/i18n`), che riempie i segnaposto `{{nome}}`.
- **Codici salvati e appunti**: stati, operazioni e mandati si mostrano con `statusLabel`, `operationLabel` e `channelLabel`
  (`web/src/components/records/StatusBadge.tsx`), mai con il codice. Per copiare un testo usare `copyText` (`web/src/lib/clipboard.ts`):
  in `http://` sulla rete locale il browser non offre gli appunti.
- **Testi generici**: nessun nome di agenzia o fornitore scritto nei testi e negli elenchi dell'interfaccia
  (vengono da impostazioni e catalogo fornitori); i mandati sono moduli configurabili. Ogni schermata va pensata
  anche per un gestionale vuoto: per provarla avviare il server con `APP_DATA_DIR` su una cartella temporanea
  e `PORT` diversa da 3000. Al primo avvio i modelli PDF si preparano con Edge in sottofondo (circa 20 secondi);
  il resto del programma si può usare subito.
- **Profilo agente, regole e registro compensi**: `shared/src/agent-profile.ts` definisce le quattro figure, i campi richiesti e i controlli di forma; `server/src/services/system/agent-rules.ts` valuta il periodo di grazia di 30 giorni, il blocco nuove pratiche/PDA per i soli dati d'identità (`isBlockingProfileField`), l'avviso per gli altri, il controllo monomandatario e gli avvisi non bloccanti sulle soglie; `server/src/services/contracts/earnings.ts` gestisce `earnings_entries`, `commission_statements`, allegati in `uploads/compensi/<userId>/` (coperti da copie, ripristino e `.wattly-profilo`) ed Excel italiano a 4 fogli con ExcelJS. Massimali e minimali Enasarco: una riga per anno in `ENASARCO_THRESHOLDS`, solo da fonte ufficiale.
- **File e righe degli allegati**: chi scrive un file e poi la sua riga usa `rowOrDrop` (`server/src/services/files/stored-files.ts`), che toglie il file se il database rifiuta la riga.
- **Pagine PDF girate**: i calcoli sono in `shared/src/pdf-rotation.ts`, usati dall'anteprima e da `services/documents/pdf-ops.ts`; un'annotazione salva in `rotation` di quanto era girata la vista (prove in `server/test/pdf-rotation.test.ts` e `pdf-ops.test.ts`).

## Licenza

[MIT](LICENSE).
