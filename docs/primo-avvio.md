# Primo avvio

[English](first-start.md) · [Torna al README](../README.it.md)

Dall'app appena scaricata alla prima pratica. Wattly mostra gli stessi passi in **Primi passi** (in *Oggi* e nel menu utente in alto a destra),
con ciò che manca di preciso. Completato il primo, in *Oggi* resta una riga con il prossimo passo: *Mostra i passi* li apre tutti. Nulla è bloccato: l'ordine è un consiglio.
Una volta completati, o nascosti con *Nascondi*, i passi spariscono da *Oggi* su ogni PC; dal menu utente si aprono ancora.

## 1. Avviare

1. Installare Wattly o scaricare i sorgenti e aprire `avvia_app.bat`, come spiegato nel [README](../README.it.md#avvio-pc-server-dufficio).
2. Sullo stesso PC, nella finestra di Wattly (versione installata) o su `http://localhost:3000` nel browser, scegliere la password dell'amministratore (utente `admin`): si entra subito. Dagli altri PC non si può.
3. Creare il primo agente, o scegliere *Lavoro da solo*. Il resto si può fare dopo.

## 2. Amministratore: preparare Wattly

| Passo | Dove | È fatto quando |
|---|---|---|
| Primo agente | Configurazione → Impostazioni → Utenti → Nuovo utente | C'è un agente attivo, oppure hai scelto *Lavoro da solo* |
| Nome dell'azienda | Configurazione → Impostazioni → Organizzazione | La *Ragione sociale mandataria* è scritta |
| Primo fornitore | Configurazione → Mandati e portali → Fornitori | C'è almeno un fornitore |
| Copie di sicurezza (facoltativo) | Configurazione → Impostazioni → Copie di sicurezza | La cartella è scelta, meglio se su un altro disco. Fino ad allora le copie si fanno accanto ai dati |
| Portale (facoltativo, solo con un modulo acceso che lo legge) | Configurazione → Mandati e portali → Agenzie | Il portale è abbinato a un'agenzia |

L'app parte senza fornitori, agenzie e portali. I fornitori si inseriscono in *Mandati e portali → Fornitori*, oppure mentre si scrive un'agenzia o un mandato: basta il nome. Le agenzie servono solo a chi lavora tramite loro.
Un [modulo](../README.it.md#moduli) acceso aggiunge da sé i suoi fornitori: quelli che non servono si eliminano e non tornano.
Un portale è facoltativo e nasce come *Solo collegamento*: nome e indirizzo da aprire nel browser.

Creato l'agente, Wattly mostra **cosa consegnargli**: indirizzo, nome utente e password provvisoria. La password non si rivede più; al bisogno se ne genera un'altra.
Da un altro PC l'indirizzo è `http://<IP-DEL-SERVER>:3000`. *Primi passi* dice poi a che punto è ogni agente.

## 3. Agente: arrivare alla prima pratica

Al primo accesso l'agente sceglie la sua password, poi trova questi passi.

| Passo | Dove | È fatto quando |
|---|---|---|
| I miei dati | Menu utente → Il mio account | Ci sono nome, codice fiscale o partita IVA validi, cellulare ed email |
| Il mio mandato | Configurazione → Mandati e portali → Mandati | È attivo, nelle sue date e ha almeno un fornitore |
| Accesso al portale (se c'è) | Configurazione → Mandati e portali → I miei accessi | L'account è collegato |
| Primo cliente | Clienti → Nuovo cliente, da bolletta o da Excel | Nome, codice fiscale o partita IVA e un contatto, senza codici errati |
| Prima fornitura | Scheda cliente → Forniture | POD o PDR valido e indirizzo completo |
| Prima pratica | Scheda cliente → Pratiche | È collegata al mandato e alla fornitura |

Il codice agente si può aggiungere dopo: Wattly lo ricorda, ma il passo resta fatto.

## Indirizzi

Nel campo della via compaiono mentre si scrive gli indirizzi già presenti in Wattly. **Cerca** (o Invio) chiede a OpenStreetMap: scegliendo una proposta si compilano
via, civico, CAP, comune e provincia. Se l'indirizzo non si trova, si scrive a mano.
