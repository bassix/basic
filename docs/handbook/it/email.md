# E-mail

In fondo alla barra laterale, sotto **E-mail**, trova **Posta in uscita**, **Recapito** e **Impostazioni**. Qui può controllare se un messaggio è partito, inviarlo di nuovo se necessario e configurare la casella da cui scrive il sito. L’elenco comprende tutti i messaggi del sito, dalle risposte alle richieste di contatto alle newsletter, dagli inviti ai collegamenti per la password e agli avvisi.

Le attività di questo capitolo sono compiti dell’amministrazione, con un’eccezione: [Verificare se un messaggio è partito](#verificare-se-un-messaggio-è-partito). Chiunque abbia accesso all’area di amministrazione può aprire **Posta in uscita**. Con i profili Redazione e Servizio contatti si vede soltanto lo stato dei messaggi della propria area. Solo il profilo Amministrazione consente di vedere destinatari e contenuti, eseguire azioni sui messaggi e accedere a **Recapito** e **Impostazioni**. Se ci sono stati problemi di invio, accanto a **Posta in uscita** compare un’indicazione come «fallite: 2».

## Attività

### Verificare se un messaggio è partito

1. Apra **E-mail › Posta in uscita**.
2. Scelga fra le schede **Tutti**, **Problemi**, **In attesa** e **Inviati**. La scheda **Copia non salvata** compare solo se ci sono copie da controllare.
3. Usi il campo **Cerca destinatario o oggetto**. Con il profilo Redazione o Servizio contatti il campo si chiama **Cerca oggetto** e non trova i destinatari. In **Filtri** può anche restringere l’elenco per **Tipo**, **Inviato dal** e **Inviato fino al**.
4. Apra il messaggio. In alto trova lo stato. L’amministrazione può inoltre seguire in **Recapito** tutte le fasi dell’invio in ordine cronologico. Con il profilo Redazione o Servizio contatti compare invece «Le Sue autorizzazioni mostrano solo lo stato di un messaggio.»

In caso di problemi, un riquadro in alto spiega all’amministrazione la causa e suggerisce come procedere, ad esempio «Verifichi l’indirizzo del destinatario.»

### Inviare di nuovo un messaggio

1. Apra il messaggio in **Posta in uscita**.
2. Scelga **Invia di nuovo** e confermi.
3. Per seguire l’invio, scelga **Apri il nuovo messaggio**.

Il sito prepara il nuovo messaggio a partire dai dati di origine. Il contenuto può quindi essere diverso da quello del primo messaggio, che rimane nell’elenco. Se l’esito dell’invio è incerto, chieda prima al destinatario se ha ricevuto l’e-mail, per evitare duplicati. Se i dati di origine sono stati eliminati definitivamente, ad esempio un commento, il messaggio non si può inviare di nuovo.

### Consultare un messaggio inviato

Apra il messaggio. Nella sezione **Contenuto** trova **Anteprima HTML** e **Anteprima in testo semplice**. Con **Scarica .eml** può salvare il messaggio come file. Per gli inviti, le richieste di reimpostazione della password e gli altri messaggi con un collegamento personale, il contenuto non viene mai conservato e quindi non si può visualizzare. Lo stesso vale per la notifica relativa a un commento o a una richiesta di contatto assegnata quando il commento, l’account del suo autore o la richiesta vengono eliminati definitivamente: la voce resta con destinatario, ora e stato, ma senza oggetto né testo.

In **Dettagli tecnici** l’amministrazione trova l’**ID messaggio**, e **Copia** lo mette negli appunti. Identifica questo preciso messaggio su tutti i server di posta. Lo comunichi al Suo fornitore di posta o a quello del destinatario: potrà ritrovare il messaggio nel proprio registro. È una lunga serie di lettere e cifre seguita dal dominio del Suo indirizzo mittente, ad esempio `<01a2…@il-suo-dominio.it>`. Nei messaggi precedenti alla versione 3.12 termina con `@basic.invalid`.

### Configurare l’account mittente

1. Apra **E-mail › Impostazioni**. La sezione **Account mittente** è la prima.
2. In **Identità account** compili **Nome account** e **Nome mittente**. Quest’ultimo è il nome che vedranno i destinatari.
3. In **Posta in uscita (SMTP)** inserisca i dati ricevuti dal fornitore di posta nei campi **Host del server**, **Porta**, **Sicurezza della connessione** (TLS, STARTTLS o NONE), **Nome utente** e **Nuova password**.
4. Scelga **Salva** in fondo a ciascuna sezione modificata.
5. In **Verifica SMTP** scelga **Verifica e attiva SMTP**. Se tutto funziona, compare il messaggio «La verifica SMTP è riuscita e questo account è ora selezionato.»
6. In **Invia un messaggio di prova** scelga un indirizzo nel campo **E-mail del destinatario**, poi selezioni **Invia messaggio di prova**.

Gli indirizzi disponibili per la prova sono quelli dei destinatari interni indicati fra i dati del proprietario del sito. Se l’elenco è vuoto, aggiunga prima un indirizzo in [Impostazioni](website.md). Alle modifiche successive, per mantenere la password salvata, lasci vuoto il campo **Nuova password**.

### Archiviare una copia nella cartella della posta inviata

1. Apra **E-mail › Impostazioni** e vada alla sezione **Posta in entrata**. Compili **Posta in entrata (IMAP)** come ha fatto per la posta in uscita. Scelga TLS per **Sicurezza della connessione** e 993 per **Porta**; STARTTLS non è supportato per leggere la posta, come indica il testo sotto **Sicurezza della connessione**. Scelga poi **Salva**.
2. In **Verifica IMAP e cartelle** scelga **Verifica IMAP**. Compaiono allora le cartelle della casella. Questo non dimostra ancora che le copie vengano salvate: il servizio in background deve usare lo stesso PHP. Se una copia non viene salvata, **Posta in uscita** ne indica il motivo.
3. Imposti **Copia dei messaggi inviati** su **Salva tramite IMAP** e scelga la cartella in **Cartella Posta inviata (IMAP)**.
4. Scelga **Salva**.

Se il fornitore di posta conserva già una copia, scelga **Copia a cura del fornitore**. Con **Nessuna copia automatica** il sito non archivia nulla.

### Sospendere l’invio

1. Apra **E-mail › Impostazioni**. In **Regole di invio e risposta** selezioni **Sospendi l’invio** e scelga **Salva**.
2. Per riprendere l’invio, tolga il segno di spunta e salvi di nuovo.

Durante la pausa i messaggi in attesa restano in coda.

### Limitare il numero di e-mail all’ora

1. Apra **E-mail › Impostazioni** e vada alla sezione **Limite di invio**.
2. Inserisca un numero intero in **E-mail inviate all’ora** e scelga **Salva**.

Contano tutti i messaggi del sito, comprese le newsletter. Raggiunto il numero, gli altri attendono in **Posta in uscita** e partono più tardi. Anche il fornitore di posta ha un limite, perciò scelga un numero più basso.

### Controllare il dominio di invio e gli indirizzi bloccati

1. Apra **E-mail › Recapito**.
2. In **Dominio di invio** controlli le voci SPF, DKIM, DMARC e MX. Per ciascuna trova un esito fra **Trovato**, **Mancante**, **Da controllare** e **Non controllato**. Dopo una modifica da parte del fornitore di posta, scelga **Controlla di nuovo**.
3. Per riabilitare un indirizzo, lo selezioni in **Indirizzi bloccati** e scelga **Rimuovi blocco**.

Il sito blocca un indirizzo quando, nell’arco di 7 giorni, due messaggi diversi inviati a quell’indirizzo tornano indietro. Il messaggio successivo non parte perché l’indirizzo è nell’elenco di esclusione. L’elenco mostra un indirizzo solo finché qualcuno lo usa sul sito (account, registrazione in attesa, cliente, iscritto) o finché **Posta in uscita** contiene ancora un messaggio per quell’indirizzo. Altrimenti la voce riporta **Indirizzo cancellato** e il blocco resta attivo. Accade subito se la persona cambia indirizzo o viene eliminata definitivamente. Non c’è nulla da ripulire: dopo **Rimuovi blocco** l’indirizzo può ricevere di nuovo la posta.

Se molti messaggi della newsletter tornano indietro, l’invio della newsletter si interrompe e in un riquadro compare **Riprendi l’invio della newsletter**. Con una lista vecchia può bastare una sola newsletter. Ripulisca la lista prima di riprendere, veda [Newsletter](newsletter.md). I messaggi di contatto e di sistema continuano a partire regolarmente.

### Se il server di posta non risponde

Il sito attende per qualche secondo la casella indicata in **Posta in entrata (IMAP)**, poi prosegue. Le e-mail partono lo stesso, perché l’invio usa il server indicato in **Posta in uscita (SMTP)**. I nuovi tentativi avvengono senza il Suo intervento:

- Le risposte e le e-mail respinte vengono recuperate entro un minuto circa da quando il server risponde.
- La copia per la cartella della posta inviata attende. Nella pagina dell’e-mail, **Recapito** mostra **Copia in attesa** e il motivo. Il tentativo successivo avviene dopo un minuto, gli altri dopo pause sempre più lunghe, al massimo di sei ore. Dopo tre giorni l’e-mail mostra **Copia non salvata**.

1. Scelga **Verifica IMAP**. Se il messaggio dice che il server di posta non risponde, controlli **Host del server**, **Porta** e **Sicurezza della connessione**.
2. Se i dati sono corretti, chieda al fornitore di posta se c’è un guasto.
3. Quando il server risponde, apra ogni e-mail con **Copia non salvata** e scelga **Salva di nuovo la copia**.

Il messaggio può anche dire che il sito non può aprire caselle di posta su questo server perché manca una funzione di PHP. In questo caso i Suoi dati di accesso non c’entrano e le e-mail continuano a partire. Apra **Dettagli** nel messaggio, chieda al Suo provider di hosting ciò che vi è indicato e scelga di nuovo **Verifica IMAP**.

## Stati e significato

| Stato | Significato |
|---|---|
| In attesa | Il messaggio è in coda. |
| Invio in corso | Il sito sta passando il messaggio al server di posta. |
| Inviato | Il server di posta ha accettato il messaggio. Questo non garantisce che sia arrivato nella posta in arrivo del destinatario. |
| Non inviato | L’invio non è riuscito. Nella pagina trova il motivo. In produzione, se manca il destinatario o il dominio è riservato, si blocca solo questa notifica. Corregga il destinatario nei dati del proprietario del sito. |
| Non confermato | Non si sa se il messaggio sia partito. |
| Non recapitabile | Il server del destinatario ha restituito il messaggio in un secondo momento. Nella pagina si legge «Questo messaggio è tornato come non recapitabile». |
| Rifiutato | Il server del destinatario ha respinto il messaggio in base alle proprie regole. |
| In ritardo | Il messaggio non è ancora arrivato. Il sito riproverà automaticamente. |
| In pausa | L’invio è sospeso oppure è stato raggiunto il limite di invio. |
| Annullato | Il messaggio è stato fermato prima dell’invio e non partirà più, ad esempio una notifica in attesa il cui commento viene eliminato definitivamente. |
| Modalità di prova | In questa installazione i messaggi non vengono recapitati ai destinatari. |
| Copia non salvata | Il messaggio è partito, ma non è stato possibile salvarne una copia nella posta inviata. |

Nelle impostazioni, per ogni connessione trova **Connessione verificata** o **Non verificata** e **Password salvata** o **Nessuna password salvata**.

## Errori e soluzioni

- Se cambia server, porta, nome utente o password, deve verificare di nuovo l’account. Scelga ancora **Verifica e attiva SMTP**.
- Se i comandi per la verifica e l’invio di prova restano disattivati, salvi prima le modifiche.
- Se compare **Copia non salvata**, verifichi la connessione IMAP e controlli la cartella. Apra poi il messaggio e scelga **Salva di nuovo la copia**. Non partirà un’altra e-mail.
- Se un’altra persona ha modificato l’account nel frattempo, scelga **Ricarica la versione più recente**. La bozza resta disponibile fino a quando ricarica la pagina.

## Impostazioni correlate

In **Impostazioni › Protezione dei moduli web** può stabilire quante e-mail possono restare in attesa. Il sito ricava i dati pubblici in calce a ogni messaggio e i destinatari interni dai dati del proprietario in [Impostazioni](website.md). Le **Firme per lingua** si trovano nella sezione **Account mittente**. Per le risposte alle richieste di contatto consulti [Contatti](contact.md), per l’invio delle newsletter veda [Newsletter](newsletter.md).

Torni all’[indice del manuale](README.md).
