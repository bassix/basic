# Guida rapida

Questa guida La accompagna dal primo accesso alla prima pagina pubblicata. Si rivolge a chi configura il sito. Per seguirla Le serve un account con il profilo **Amministrazione**.

Segua i dieci passaggi nell’ordine. Ogni passaggio indica l’obiettivo, il punto dell’area di amministrazione in cui lavorare, il risultato e il capitolo con i dettagli.

Nei passaggi compaiono tre ruoli: il proprietario del sito, l’amministrazione e l’assistenza tecnica. Li spiega [Chi fa che cosa](README.md#chi-fa-che-cosa). I passaggi 3, 4, 8 e 10 richiedono l’amministrazione, e ciascuno lo indica.

Tenga a portata di mano:

- L’indirizzo dell’area di amministrazione: l’indirizzo del sito seguito da `/admin/`.
- Il Suo accesso: un invito ricevuto per e-mail, oppure un indirizzo e-mail e una password forniti dall’assistenza tecnica.
- I dati del proprietario del sito per il piè di pagina e le note legali: nome, forma giuridica, indirizzo, numero di telefono e indirizzo e-mail.
- I dati di accesso alla casella di posta da cui il sito invia le e-mail: server, porta, nome utente e password. Li riceve dal fornitore di posta.
- Un’immagine in formato JPEG, PNG o WebP e il testo della Sua prima pagina.

## Attività

### Passaggio 1: accedere

Obiettivo: ha effettuato l’accesso, l’area di amministrazione è nella Sua lingua e la password la conosce solo Lei.

Dove: la pagina di accesso dell’area di amministrazione.

1. Se ha ricevuto un invito per e-mail, apra il collegamento che contiene. Nella pagina **Accetta l’invito** inserisca una password in **Nuova password** e scelga **Imposta la password**. Si apre la pagina **Accedi**.
2. Se non ha un invito, apra l’indirizzo dell’area di amministrazione: arriva alla pagina **Accedi**.
3. Compili **Indirizzo e-mail** e **Password** e scelga **Accedi**.
4. Se l’area di amministrazione è in un’altra lingua, selezioni la Sua immagine del profilo in alto a destra, poi **Lingua** e la Sua lingua.
5. Se la password Le è stata comunicata da un’altra persona, la cambi subito. Selezioni la Sua immagine del profilo e poi **Il mio profilo**. Scelga **Cambia password**, compili **Password attuale** e **Nuova password** e scelga di nuovo **Cambia password**. Dopo il cambio si trova ancora nella pagina **Il mio profilo**. Scelga **Pannello di controllo** nella barra laterale.

Risultato: vede la pagina **Pannello di controllo**.

Il collegamento di un invito è valido per 48 ore. Per approfondire: [Accedere all’area di amministrazione](README.md#accedere-allarea-di-amministrazione) e [Modificare il proprio profilo](accounts.md#modificare-il-proprio-profilo).

### Passaggio 2: orientarsi

Obiettivo: sa dove trovare le sezioni, l’aiuto e il Suo sito.

Dove: **Pannello di controllo**.

1. Guardi la barra laterale a sinistra. In alto ci sono le sezioni per il lavoro di ogni giorno, come **Contenuto**, **Media** e **Contatti**. Sotto la linea di separazione trova **E-mail**, **Utenti**, **Impostazioni** e **Moduli**.
2. Scelga **Aiuto** accanto al titolo della pagina. Il manuale si apre al capitolo relativo alla pagina in cui si trova.
3. Scelga **Visualizza il sito** nella barra superiore. Il sito pubblico si apre in una nuova scheda.
4. Selezioni il campo di ricerca **Cerca o vai a…** oppure prema Ctrl K (⌘K su Mac). La ricerca trova pagine dell’area di amministrazione, impostazioni e contenuti.

Risultato: raggiunge ogni sezione dalla barra laterale o dalla ricerca.

Per approfondire: [Orientarsi nell’area di amministrazione](help.md#orientarsi-nellarea-di-amministrazione).

### Passaggio 3: inserire il nome del sito e il proprietario

Obiettivo: il nome del sito è corretto, il piè di pagina e le note legali riportano i dati del proprietario e le richieste di contatto arrivano alla casella di posta giusta.

Dove: **Impostazioni › Sito web**. Solo l’amministrazione può aprire questa pagina.

1. Nella sezione **Sito** inserisca il nome in **Nome del sito**. Controlli **Lingua predefinita** e **Lingue attive**. Scelga **Salva** in questa sezione. Finché non ha modificato nulla, **Salva** non si può scegliere e non c’è nulla da salvare.
2. Scorra fino a **Proprietario del sito**. Compili **Azienda**, **Persone e ruoli**, **Indirizzo** e **Contatti pubblici**.
3. In **Destinatari interni** inserisca un indirizzo sia in **Destinatari delle richieste di contatto** sia in **Destinatari delle notifiche di sistema**. Con **Aggiungi indirizzo** ne aggiunge altri.
4. In **Dati legali** compili ciò che riguarda il proprietario, per esempio **Numero di registrazione** o **Partita IVA**.
5. Controlli l’**Anteprima**. Mostra il piè di pagina e le note legali con i dati inseriti.
6. Scelga **Salva** in fondo al modulo.

Risultato: il piè di pagina e le note legali del sito riportano i dati. Gli indirizzi interni non vi compaiono mai.

Per approfondire: [Inserire i dati del proprietario del sito](website.md#inserire-i-dati-del-proprietario-del-sito).

### Passaggio 4: configurare l’invio delle e-mail

Obiettivo: il sito invia le e-mail, cioè gli inviti, le risposte alle richieste di contatto e le notifiche.

Dove: **E-mail › Impostazioni**. Solo l’amministrazione può aprire questa pagina.

1. Nella sezione **Account mittente**, in **Identità account**, compili **Nome account** e **Nome mittente**. Il nome del mittente è quello che vedono i destinatari.
2. In **Posta in uscita (SMTP)** inserisca i dati ricevuti dal fornitore di posta: **Host del server**, **Porta**, **Sicurezza della connessione**, **Nome utente** e **Nuova password**.
3. Scelga **Salva** in fondo a ogni sezione modificata.
4. In **Verifica SMTP** scelga **Verifica e attiva SMTP**.
5. In **Invia un messaggio di prova** scelga un indirizzo del passaggio 3 nel campo **E-mail del destinatario**, poi scelga **Invia messaggio di prova**.
6. Apra **E-mail › Posta in uscita**. Il messaggio di prova è nella scheda **Inviati**.

Risultato: compare il messaggio «La verifica SMTP è riuscita e questo account è ora selezionato.» Il messaggio di prova è arrivato nella Sua casella di posta.

Se nella sezione legge già **Connessione verificata**, l’account è configurato. In questo caso invii solo il messaggio di prova. Per approfondire: [Configurare l’account mittente](email.md#configurare-laccount-mittente).

### Passaggio 5: controllare le note legali e l’informativa sulla privacy

Obiettivo: i testi legali del sito sono corretti prima che arrivino i visitatori.

Dove: **Impostazioni › Note legali e privacy**.

1. In **Testi legali** controlli lo stato di **Note legali** e **Informativa sulla privacy** in ogni lingua. Con **Testo iniziale** il sito mostra il testo fornito in origine, completato con i dati del passaggio 3.
2. Scelga un testo legale in una lingua e lo legga.
3. Corregga **Titolo** e **Testo (Markdown)** se qualcosa non è esatto. Poi scelga **Salva bozza** in ogni caso, anche se lascia il testo com’è. Un testo fornito con il sito non è ancora una bozza. Senza bozza non c’è anteprima e **Pubblica** non si può scegliere.
4. Scelga **Mostra anteprima** e controlli la bozza.
5. Scelga **Pubblica** e confermi con **Pubblica**.
6. Ripeta l’operazione per ogni lingua del sito.

Risultato: in **Testi legali** le note legali e l’informativa sulla privacy riportano **Pubblicato** con la data in ogni lingua del sito.

I testi forniti con il sito sono modelli. Li faccia verificare da un legale prima di mettere online il sito. Per approfondire: [Modificare e pubblicare un testo legale](website.md#modificare-e-pubblicare-un-testo-legale).

### Passaggio 6: caricare un’immagine e descriverla

Obiettivo: l’immagine è nella libreria multimediale e ha una descrizione.

Dove: **Media**.

1. Scelga **Carica file** oppure trascini il file nell’area apposita.
2. Attenda che nell’elenco **Caricamenti** compaia **Pronta**.
3. Scelga **Mostra dettagli** sull’immagine.
4. Selezioni la **Lingua**. Compili **Titolo** e **Testo alternativo**. Il testo alternativo dice che cosa mostra l’immagine. Viene letto ad alta voce a chi non può vederla.
5. Scelga **Salva**.

Risultato: l’immagine ha l’etichetta **Non rilasciata**. I visitatori non la vedono ancora. La rilascerà nel passaggio 8 insieme alla pagina.

Per approfondire: [Caricare i file](media.md#caricare-i-file) e [Descrivere un’immagine](media.md#descrivere-unimmagine).

### Passaggio 7: scrivere la prima pagina

Obiettivo: la pagina è salvata con un testo e un’immagine.

Dove: **Contenuto › Pagine**.

1. Scelga **Nuovo**. Nella finestra **Scegli il tipo di contenuto** selezioni **Crea pagina**.
2. Apra la scheda della lingua in cui scrive. Compili **Titolo**, **Identificatore URL** e **Descrizione breve**.
3. In **Blocchi** scelga **Testo** come **Tipo di blocco**, poi **Aggiungi blocco**. Scriva il testo nel campo **Testo**.
4. Scelga **Immagine** come **Tipo di blocco**, poi **Aggiungi blocco**. Con **Scegli dalla libreria multimediale** apra la libreria e prenda l’immagine del passaggio 6 con **Usa immagine**.
5. Scelga **Salva**.
6. Controlli i blocchi con **Anteprima**. Con **Torna alla modifica** riapre il modulo.

Risultato: la pagina ha lo stato **Bozza**. I visitatori non la vedono ancora.

Per approfondire: [Creare una pagina](content.md#creare-una-pagina).

### Passaggio 8: posizionare la pagina nella struttura e pubblicarla

Obiettivo: la pagina ha un indirizzo ed è pubblica.

Dove: la pagina aperta in **Contenuto › Pagine**. Solo l’amministrazione può posizionare una pagina. Può pubblicare anche chi ha il profilo **Redazione**.

1. Nella sezione **Dove appare questo?** scelga **+ Posiziona nella struttura…**.
2. In **Area menu** scelga il menu a cui appartiene la pagina, per esempio la navigazione principale. Imposti **Voce genitore** e **Posizione**.
3. Controlli l’**Anteprima indirizzo** e scelga **Posiziona**.
4. Scelga **Pubblica** in alto nella pagina.
5. Se la finestra di conferma nomina la Sua immagine, scelga **Pubblica con 1 immagine**. Così rilascia anche l’immagine. Se non ne nomina nessuna, scelga **Conferma**.

Risultato: la pagina ha lo stato **Pubblicato**. Si trova nel menu scelto e i visitatori la raggiungono all’indirizzo indicato nell’anteprima.

Per approfondire: [Inserire una pagina nel menu (amministrazione)](content.md#inserire-una-pagina-nel-menu-amministrazione) e [Pubblicare una pagina](content.md#pubblicare-una-pagina).

### Passaggio 9: controllare il sito e il modulo di contatto

Obiettivo: ha visto ciò che vedono i visitatori. Una richiesta arriva a Lei e la Sua risposta arriva al mittente.

Dove: **Visualizza il sito**, poi **Contatti › Richieste di contatto**. Oltre all’amministrazione, può rispondere alle richieste chi ha il profilo **Servizio contatti**.

1. Scelga **Visualizza il sito** nella barra superiore. Apra la nuova pagina. Controlli il testo, l’immagine, il piè di pagina e le note legali.
2. Apra il modulo di contatto del sito. Invii una richiesta di prova con un Suo indirizzo e-mail.
3. Torni nell’area di amministrazione. Nella barra laterale, un numero accanto a **Richieste di contatto** conta le nuove richieste. Anche i destinatari del passaggio 3 ricevono un’e-mail.
4. Apra **Contatti › Richieste di contatto** e poi la richiesta. Scriva la risposta nel campo **Risposta** e scelga **Invia e segna come completata**.
5. Controlli la casella di posta dell’indirizzo usato: la risposta è arrivata.

Risultato: la pagina, il modulo di contatto e le e-mail funzionano insieme.

Per approfondire: [Leggere una richiesta e rispondere](contact.md#leggere-una-richiesta-e-rispondere).

### Passaggio 10: invitare un collega o una collega

Obiettivo: una seconda persona può accedere e occuparsi dei propri compiti.

Dove: **Utenti**. Solo l’amministrazione può aprire questa pagina.

1. Scelga **Invita un membro del personale**.
2. Inserisca l’**Indirizzo e-mail**. Se vuole, compili anche **Nome visualizzato (facoltativo)**.
3. In **Lingua** scelga la lingua dell’invito e dell’area di amministrazione per questa persona.
4. In **Profili** selezioni almeno un profilo. Con **Redazione** la persona lavora su pagine, articoli e media. Con **Servizio contatti** risponde alle richieste di contatto. Con **Amministrazione** può fare tutto.
5. Scelga **Invia l’invito**.

Risultato: l’account compare nell’elenco con lo stato **In attesa**. La persona riceve un collegamento con cui imposta la password entro 48 ore.

Per approfondire: [Invitare un membro del personale](accounts.md#invitare-un-membro-del-personale).

## Stati e significato

Nei dieci passaggi incontra questi stati.

| Stato | Dove | Significato |
| --- | --- | --- |
| **Connessione verificata** | **E-mail › Impostazioni** | Il sito raggiunge il server del fornitore di posta. |
| **Testo iniziale** | **Testi legali** | Il sito mostra il testo fornito in origine. Un testo Suo non è ancora pubblicato. |
| **Non rilasciata** | **Media** | L’immagine è protetta. Il sito non la mostra. |
| **Bozza** | **Contenuto › Pagine** | La pagina è salvata e non è pubblica. |
| **Non posizionato** | **Contenuto › Pagine** | La pagina non ha ancora una posizione nella struttura e quindi non ha un indirizzo. |
| **Pubblicato** | **Contenuto › Pagine** | I visitatori vedono la pagina. |
| **In attesa** | **Utenti** | La persona è stata invitata e non ha ancora impostato la password. |

## Errori e soluzioni

- Il collegamento del Suo invito è scaduto. Chieda un nuovo invito alla persona che L’ha invitata.
- Nella barra laterale manca una sezione citata in questa guida. Al Suo account manca il profilo **Amministrazione** oppure il modulo è disattivato in **Moduli**.
- Non riesce a scegliere **Verifica e attiva SMTP**. Salvi prima le modifiche.
- **E-mail del destinatario** non propone nessun indirizzo. Inserisca un indirizzo in **Destinatari interni**, come nel passaggio 3.
- Nella pagina manca **+ Posiziona nella struttura…**. Questa azione è visibile solo all’amministrazione.
- La pagina è pubblicata e non si raggiunge a nessun indirizzo. Ha lo stato **Non posizionato**. Esegua i primi tre punti del passaggio 8.
- Sul sito manca l’immagine. La apra in **Media** con **Mostra dettagli** e scelga **Rilascia anteprima**.
- Ha pubblicato troppo presto. Scelga **Ritira pubblicazione** nella pagina. La pagina torna a essere una bozza.

## Impostazioni correlate

Dopo i dieci passaggi può proseguire così:

- I colori e il carattere del sito si scelgono in **Impostazioni › Aspetto**. Veda [Scegliere i colori e il carattere](website.md#scegliere-i-colori-e-il-carattere).
- Per altre pagine, altre lingue di una pagina e il menu veda [Contenuto](content.md).
- Per gli articoli con data, categorie e tag veda [Blog](blog.md).
- Per gli iscritti e le campagne veda [Newsletter](newsletter.md).
- Per sapere quali moduli usa il Suo sito veda [Moduli](README.md#moduli).

Le attività del lavoro di ogni giorno sono in [Attività frequenti](use-cases.md). Torni alla [pagina iniziale del manuale](README.md).
