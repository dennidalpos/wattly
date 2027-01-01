# Primo avvio

[English](first-start.md) · [Torna al README](../README.it.md)

Dall'app appena scaricata alla prima pratica. Wattly mostra gli stessi passi in **Primi passi** (in *Oggi* e nel menu utente in alto a destra),
con ciò che manca di preciso. Completato il primo, in *Oggi* resta una riga con il prossimo passo: *Mostra i passi* li apre tutti. Nulla è bloccato: l'ordine è un consiglio.
Una volta completati, o nascosti con *Nascondi*, i passi spariscono da *Oggi* su ogni PC; dal menu utente si aprono ancora.

## 1. Avviare

1. Installare Wattly o scaricare i sorgenti e aprire `avvia_app.bat`, come spiegato nel [README](../README.it.md#avvio-pc-server-dufficio).
2. Sullo stesso PC, nella finestra di Wattly (versione installata) o su `http://localhost:3000` nel browser (ZIP o sorgenti), scegliere la password dell'amministratore (utente `admin`): si entra subito. Dagli altri PC non si può.
3. Creare il primo agente, o scegliere *Lavoro da solo*. Il resto si può fare dopo.

## 2. Amministratore: preparare Wattly

| Passo | Dove | È fatto quando |
|---|---|---|
| Primo agente | Impostazioni → Utenti → Nuovo utente | C'è un agente attivo, oppure hai scelto *Lavoro da solo* |
| Nome dell'azienda | Impostazioni → Azienda | La *Ragione sociale mandataria* è scritta |
| Fornitori | Fornitori e agenzie → Fornitori → *Elenco ufficiale* o *Nuovo fornitore* | C'è almeno un fornitore |
| Agenzie e mandati (facoltativo) | Fornitori e agenzie → Agenzie o Mandati | Un'agenzia ha i suoi fornitori, o c'è un mandato diretto |
| Modulo dell'agenzia (facoltativo) | Impostazioni → Moduli | Un modulo è acceso |
| Portale (facoltativo, solo con un modulo acceso che lo legge) | Fornitori e agenzie → Agenzie | Il portale è abbinato a un'agenzia |
| Copie di sicurezza (facoltativo) | Impostazioni → Dati → Copie di sicurezza e ripristino | La cartella è scelta, meglio se su un altro disco. Fino ad allora le copie si fanno accanto ai dati |

L'app parte senza fornitori, agenzie e portali. I fornitori si inseriscono in *Fornitori e agenzie → Fornitori*, oppure mentre si scrive un'agenzia o un mandato: basta il nome. La scheda dedicata *Elenco ufficiale* mostra tutti i venditori di luce e gas pubblicati da ARERA (paginati a `50 / 100 / 200`), li importa singolarmente o in blocco con P.IVA, ragione sociale, sito web e abilitazioni, e consente di attivare un aggiornamento periodico facoltativo (`Spento` di default). *Scarica le offerte attive* aggiunge, solo quando lo premi, quante offerte luce, gas e dual ha oggi ogni venditore, dai dati aperti del Portale Offerte. Ogni fornitore può restare attivo o segnato come *Non trattato* (nascosto dai selettori di vendita ma valido per lo storico). Un fornitore già presente si riconosce dalla partita IVA; se ha solo lo stesso nome, Wattly chiede conferma. Le agenzie servono solo a chi lavora tramite loro.
Un [modulo](../README.it.md#moduli) acceso aggiunge da sé i suoi fornitori: quelli che non servono si eliminano e non tornano.
Un portale arriva solo da un modulo acceso che lo legge. Il sito di un'agenzia si scrive nella sua scheda, in *Sito web*.

Creato l'agente, Wattly mostra **cosa consegnargli**: indirizzo, nome utente e password provvisoria. La password non si rivede più; al bisogno se ne genera un'altra.
Da un altro PC l'indirizzo è `http://<IP-DEL-SERVER>:3000`. *Primi passi* dice poi a che punto è ogni agente.

Chi può vedere i clienti di tutti (Amministratore, Backoffice) entrando vede solo i propri dati: per quelli degli agenti si sceglie un nome, o **Tutti gli agenti**, dal selettore in alto.

## 3. Agente: arrivare alla prima pratica

Al primo accesso l'agente sceglie la sua password, poi trova questi passi.

| Passo | Dove | È fatto quando |
|---|---|---|
| I miei dati | Impostazioni → Profilo | Ci sono inquadramento e dati che richiede, nome, codice fiscale o partita IVA validi, cellulare ed email |
| Il mio mandato | Fornitori e agenzie → Mandati | È attivo, nelle sue date e ha almeno un fornitore |
| Accesso al portale (se c'è) | Portali → Accessi ai portali | L'account è collegato |
| Primo cliente | Clienti → Nuovo cliente, Da bolletta, Scheda PDF o Importa (modello Excel, CSV) | Nome, codice fiscale o partita IVA e un contatto, senza codici errati |
| Prima fornitura | Scheda cliente → Forniture | POD o PDR valido e indirizzo completo |
| Prima pratica | Nuovo → Pratica, o Scheda cliente → Pratiche | È collegata al mandato e alla fornitura |

Il codice agente si può aggiungere dopo: Wattly lo ricorda, ma il passo resta fatto.

I nuovi agenti scrivono inquadramento, nome, cognome, codice fiscale e, per le società, ragione sociale in *Impostazioni → Profilo* prima di creare nuove pratiche o PDA; il resto del profilo fiscale e il metodo di lavoro si completano anche dopo, e un avviso elenca che cosa manca (Wattly controlla solo la forma dei dati e non sostituisce il commercialista). Gli utenti già presenti al passaggio da una versione precedente hanno 30 giorni per i dati che bloccano; la modifica delle pratiche esistenti e la Scheda raccolta dati restano possibili e l'Amministratore può attivare una deroga.

## Indirizzi

Nel campo della via compaiono mentre si scrive gli indirizzi già presenti in Wattly. **Cerca** (o Invio) chiede a OpenStreetMap: scegliendo una proposta si compilano
via, civico, CAP, comune e provincia. Se l'indirizzo non si trova, si scrive a mano.
