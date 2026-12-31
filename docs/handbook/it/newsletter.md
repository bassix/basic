# Newsletter

Con il modulo Newsletter può raccogliere le iscrizioni che arrivano dalla pagina dei contatti del sito e inviare campagne per e-mail. Per ricevere una campagna, ogni iscritto deve prima confermare il proprio indirizzo. Nella barra laterale, sotto **Newsletter**, trova **Iscritti**, **Liste**, **Segmenti**, **Campagne** e **Impostazioni**.

Con il profilo Redazione può scrivere le campagne, vederle in anteprima e inviare test. Tutto il resto spetta all’amministrazione, come indicano i titoli.

Dopo il ripristino le campagne restano sospese finché il gestore del sito non fornisce l’elenco delle disiscrizioni o autorizza esplicitamente l’invio.

## Attività

### Cercare un iscritto (amministrazione)

1. Apra **Newsletter › Iscritti**.
2. Scriva un indirizzo in **Cerca per indirizzo** oppure restringa la ricerca con i filtri **Stato**, **Lingua**, **Lista**, **Iscritto dal** e **Iscritto fino al**.
3. Apra la riga della persona che cerca per consultare **Dettagli**, **Liste** e **Cronologia del consenso**.

Nei riquadri sopra l’elenco trova il numero degli iscritti e le **Iscrizioni in quest’ora**. Se si supera il limite orario, il sito rifiuta nuove iscrizioni fino allo scadere dell’ora. Un avviso indica fino a quando.

### Aggiungere un iscritto a mano (amministrazione)

Prima occorre: l’account mittente mostra **Connessione verificata** ([passaggio 4 della Guida rapida](quick-start.md#passaggio-4-configurare-linvio-delle-e-mail)). L’e-mail di conferma parte da lì.

1. In **Newsletter › Iscritti** scelga **Aggiungi iscritto**.
2. Inserisca l’**Indirizzo e-mail** e scelga la **Lingua** da usare per il messaggio di conferma e la newsletter.
3. Selezioni le **Liste** a cui iscrivere la persona.
4. Scelga **Aggiungi iscritto**.

La persona riceverà un’e-mail di conferma. Solo dopo aver confermato l’iscrizione comincerà a ricevere la newsletter. Il sito rifiuta gli indirizzi già iscritti, quelli cancellati su richiesta e quelli da cui i messaggi tornano indietro ripetutamente.

### Importare gli iscritti da un file (amministrazione)

1. In **Newsletter › Iscritti** scelga **Importa**.
2. Scelga un file CSV o lo trascini sul campo. La colonna `email` è obbligatoria. Le colonne `name`, `locale`, `list`, `consented_at`, `source` ed `evidence` sono facoltative.
3. In **Importa come** scelga **In attesa: invia il messaggio di conferma**. Usi **Confermato: dispongo di una prova del consenso** solo se può documentare il consenso. In questo caso descriva la prova nel campo che compare.
4. Scelga **Importa**.

Nel riepilogo trova **Righe lette**, **Iscritti creati**, **Messaggi di conferma in coda** e **Righe saltate**. Per ogni riga saltata è indicato il motivo. Il file può contenere al massimo 50.000 righe e non deve superare i 5 MB.

Se durante l’aggiunta o l’importazione di iscritti compare un tempo di attesa, attenda prima di riprovare. Se invia il modulo con un indirizzo e-mail non valido o senza la prova del consenso richiesta, il messaggio di errore del campo sostituisce il tempo di attesa.

### Esportare gli iscritti (amministrazione)

1. In **Newsletter › Iscritti** applichi i filtri che Le servono. Sul telefono apra prima **Filtri**.
2. Scelga **Esporta CSV**.

Per consegnare a una sola persona una copia dei suoi dati, apra la scheda dell’iscritto e scelga **Scarica i dati personali**. Gli altri punti in cui la persona può comparire sono in [Dati personali: accesso e cancellazione](personal-data.md).

### Modificare le iscrizioni alle liste (amministrazione)

Per una sola persona, apra la scheda dell’iscritto, aggiunga o tolga il segno di spunta accanto alle liste e scelga **Salva le liste**.

Per più persone proceda così.

1. Selezioni le righe oppure usi **Seleziona tutti in questa pagina**. Se ci sono altri iscritti che soddisfano i criteri del filtro, può includerli tutti nella selezione.
2. Scelga **Aggiungi a una lista …** o **Rimuovi da una lista …** e indichi la lista.
3. Se aggiunge persone, spunti la casella per confermare di avere il loro consenso. Scelga quindi **Aggiungi alla lista** o **Rimuovi dalla lista**.

### Creare liste e segmenti (amministrazione)

Una lista raggruppa gli iscritti, ad esempio per argomento. Le liste pubbliche compaiono nel modulo di iscrizione e nelle impostazioni della newsletter di ciascun iscritto. Per le liste private spetta a Lei aggiungere gli iscritti.

1. Apra **Newsletter › Liste** e scelga **Nuova lista**.
2. Nel campo **Chiave** usi solo lettere minuscole, cifre e trattini. La chiave serve per le importazioni e le esportazioni. Inserisca almeno un nome in **Nome per lingua**.
3. Per rendere pubblica la lista, selezioni **Offri questa lista nel modulo di iscrizione e nelle impostazioni della newsletter dell’iscritto**.
4. Scelga **Salva lista**.

Un segmento è un filtro salvato che seleziona gli iscritti confermati in base a lista, lingua, provenienza e date di iscrizione. Apra **Newsletter › Segmenti**, scelga **Nuovo segmento**, imposti il filtro e scelga **Salva segmento**.

### Scrivere una campagna

1. Apra **Newsletter › Campagne** e scelga **Nuova campagna**.
2. Compili il campo **Nome della campagna**. Il nome è visibile solo a Lei e ai colleghi.
3. In **Lingue** scelga una lingua e compili **Oggetto**, **Testo di anteprima nella posta in arrivo** (facoltativo) e **Messaggio**. Il testo nella lingua predefinita è obbligatorio e viene usato anche per le lingue in cui manca il testo.
4. Scelga **Salva**. Con **Anteprima** può vedere il messaggio su telefono o computer, in modalità chiara o scura, con o senza il nome del destinatario.

Sotto **Messaggio** trova le istruzioni per la formattazione. Per inserire il nome registrato, scriva `{{name}}`. Con `{{name|gentile lettore}}`, se manca il nome, comparirà «gentile lettore». Usi **Inserisci immagine** per scegliere le immagini. Può usare solo quelle già autorizzate nella raccolta multimediale (veda [Media](media.md)).

### Inviare un test

1. Salvi la campagna.
2. Scelga **Invia test**, selezioni fino a cinque indirizzi interni e scelga di nuovo **Invia test**.

I test arrivano solo ai destinatari interni indicati fra i dati del proprietario del sito, mai agli iscritti. Se non ci sono indirizzi interni, la finestra lo segnala. L’amministrazione vi trova **Apri Proprietario del sito**. Con il profilo Redazione chieda all’amministrazione di inserirne uno. Prima di inviare la campagna deve aver inviato una prova del testo salvato.

### Inviare o programmare una campagna (amministrazione)

Prima occorre: almeno un iscritto ha lo stato **Confermato**. L’account mittente mostra **Connessione verificata** ([passaggio 4 della Guida rapida](quick-start.md#passaggio-4-configurare-linvio-delle-e-mail)), e in **Destinatari interni** c’è un indirizzo per il test ([passaggio 3](quick-start.md#passaggio-3-inserire-il-nome-del-sito-e-il-proprietario)).

1. In **Destinatari** selezioni le liste a cui inviare la campagna. Se non ne seleziona nessuna, la campagna andrà a tutti gli iscritti confermati. Può limitare i destinatari con **Restringi con un segmento**. Salvi le modifiche.
2. Scelga **Invia o programma**.
3. In **Quando** scelga **Ora** oppure **Più tardi**. Per l’invio differito imposti data e ora secondo il fuso orario del sito.
4. Controlli il numero dei destinatari e la durata prevista, poi confermi con **Invia a … iscritti**.

Per l’invio vale il testo salvato al momento della programmazione. Chi annulla l’iscrizione prima che parta il proprio messaggio non lo riceverà.

### Sospendere, riprendere o annullare l’invio (amministrazione)

Durante l’invio scelga **Metti in pausa**. Con **Riprendi** l’invio prosegue dal punto in cui si era interrotto, senza che nessuno riceva due volte il messaggio. Con **Annulla campagna** blocca tutti i messaggi ancora in attesa. Non può richiamare quelli già partiti.

### Controllare i messaggi che non sono partiti (amministrazione)

Apra una campagna già inviata o in corso di invio e scelga **Visualizza destinatari** o **Mostra le non riuscite**. Da qui può scegliere **Riprova i messaggi non inviati di questa campagna**.

## Stati e significato

Per gli iscritti può trovare i seguenti stati.

- **In sospeso**. L’iscritto non ha ancora confermato l’indirizzo e non riceve campagne.
- **Confermato**. L’iscritto riceve le campagne.
- **Disiscritto**. La persona ha annullato l’iscrizione. Solo la persona stessa può iscriversi di nuovo dal sito.
- **Non recapitabile**. Il recapito a questo indirizzo è fallito in modo definitivo.
- **Bloccato**. Lei ha bloccato l’indirizzo, che non riceverà più la newsletter nemmeno dopo una nuova iscrizione.
- **Cestino**. L’iscritto è stato spostato nel cestino. Non riceve messaggi della newsletter e il collegamento di conferma non funziona più.

Per le campagne lo stato indica a che punto è l’invio.

- **Bozza**. La campagna è in preparazione. Anche una campagna già programmata torna in bozza se la salva di nuovo.
- **Programmata**. La campagna è in attesa dell’ora stabilita.
- **In invio**. I messaggi stanno partendo.
- **In pausa**. L’invio è sospeso. Una nota sulla campagna ne spiega il motivo, ad esempio una pausa impostata in **E-mail › Impostazioni** o troppi messaggi respinti.
- **Inviata** e **Annullata**. La campagna è conclusa. Non può più modificarla, ma può copiarla con **Duplica**.
- **Inviata parzialmente**. Alcuni invii non sono riusciti.

«Inviata» indica che il server di posta ha accettato il messaggio. Non garantisce che sia arrivato nella posta in arrivo del destinatario.

## Errori e soluzioni

- Se ha spostato un iscritto nel cestino per errore, apra **Cestino**, selezioni la persona e scelga **Ripristina**. L’iscritto torna allo stato precedente.
- Per cancellare definitivamente un iscritto, lo sposti prima nel cestino e da lì scelga **Elimina definitivamente**. Il sito conserva solo un’impronta dell’indirizzo in forma illeggibile per evitare di aggiungerlo di nuovo per errore durante un’importazione. L’operazione è irreversibile. Gli altri punti sono in [Dati personali: accesso e cancellazione](personal-data.md).
- Se modifica una campagna programmata, al salvataggio perde la programmazione. Invii un nuovo test e programmi di nuovo la campagna.
- Se ha avviato l’invio alle liste sbagliate, lo sospenda o lo annulli subito. Non può richiamare i messaggi già partiti.
- Se elimina una lista, le persone restano iscritte alla newsletter, ma non potrà recuperare le associazioni alla lista. Non può eliminare una lista ancora in uso in una campagna in bozza, programmata o in corso di invio.

## Impostazioni correlate

Solo l’amministrazione vede le impostazioni. In **Newsletter › Impostazioni** può controllare se è tutto pronto per l’invio e se il modulo di iscrizione è visibile sul sito. Il modulo di iscrizione resta nascosto se la newsletter è disattivata, se manca un account mittente pronto all’uso, se l’invio è in pausa o bloccato per precauzione a causa dei messaggi respinti oppure se manca una lista pubblica.

Per inviare serve un account mittente verificato. L’invio dipende anche dallo stato del recapito indicato in [E-mail](email.md). Gli indirizzi interni per i test si trovano fra i dati del proprietario in [Impostazioni](website.md). Solo l’amministrazione può modificare l’account e gli indirizzi. Può anche attivare e disattivare la newsletter in **Moduli**. La disattivazione non cancella alcun dato.

Torni all’[indice del manuale](README.md).
