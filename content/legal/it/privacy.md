<!-- Template, not legal advice. Adapt to the operator and obtain qualified legal review before publication. -->

# Informativa sulla privacy

Questo modello descrive il trattamento standard dei dati di {{site.siteName}} ai sensi del GDPR per un operatore stabilito in Germania. Prima della pubblicazione, completare ogni campo contrassegnato e adattare il testo alle effettive pratiche di hosting, ai servizi di posta elettronica, alle finalità e alle modalità di cancellazione. I campi dell’operatore lasciati vuoti non sostituiscono le informazioni obbligatorie.

## Titolare del trattamento e contatto per la protezione dei dati

| Voce | Dettagli |
|---|---|
| Titolare del trattamento | {{operator.public.legalName}} |
| Via e numero civico | {{operator.public.address.street}} {{operator.public.address.houseNumber}} {{operator.public.address.addressSuffix}} |
| Codice postale e città | {{operator.public.address.postalCode}} {{operator.public.address.city}} |
| Paese | {{operator.public.address.countryCode}} |
| Responsabile della protezione dei dati, se nominato | {{operator.public.details.dpoName}} |
| E-mail | {{operator.public.email}} |
| Telefono | {{operator.public.phone}} |
| Cellulare | {{operator.public.mobile}} |
| WhatsApp, se offerto | {{operator.public.whatsapp}} |

I dati di contatto elettronici vengono forniti in forma mascherata per ridurre la raccolta automatizzata e sono visualizzati da JavaScript dopo il caricamento della pagina. [DA COMPLETARE, SE APPLICABILE: dati di contatto di un eventuale responsabile della protezione dei dati nominato.]

## Hosting e log del server

Per fornire questo sito web e proteggerlo dagli attacchi, l’infrastruttura tratta dati di connessione, tra cui l’indirizzo IP, il metodo della richiesta, il percorso richiesto, lo stato della risposta e informazioni tecniche sulla tempistica. L’indirizzo registrato nei log può essere l’indirizzo di connessione di un proxy oppure quello del visitatore, a seconda della configurazione. Il trattamento dell’indirizzo IP non è automaticamente anonimo. I campi effettivamente registrati e i periodi di conservazione sono specificati di seguito.

La base giuridica è l’articolo 6, paragrafo 1, lettera f), del GDPR: il nostro interesse a gestire un sito web sicuro e affidabile. Il formato standard dei log di accesso omette i parametri della query; gli ulteriori log di hosting, errori e sicurezza dipendono dall’ambiente effettivo.

| Voce | Dettagli |
|---|---|
| Fornitore di hosting | {{operator.public.details.hostingProvider}} |
| Paese di hosting | {{operator.public.details.hostingCountry}} |
| Log effettivi, campi di dati e conservazione | [DA COMPLETARE: ogni destinazione dei log, i campi raccolti, i periodi di conservazione giustificati e la procedura di cancellazione.] |

## Cookie e archiviazione locale

L’applicazione standard memorizza le seguenti informazioni per le preferenze o l’accesso autorizzato. L’articolo 25 TDDDG si applica all’archiviazione locale così come ai cookie. L’accesso strettamente necessario per una funzione espressamente richiesta può rientrare nell’articolo 25, paragrafo 2, numero 2, TDDDG; negli altri casi è necessario il consenso preventivo. Occorre valutare se l’eccezione riguardi una particolare preferenza persistente, tenendo conto del servizio e del periodo di archiviazione effettivi. L’assenza di pubblicità non comporta un’esenzione generale dal consenso.

| Nome | Finalità e attivazione | Periodo di archiviazione |
|---|---|---|
| `bx_scheme` | Cookie; visitatori che scelgono la modalità chiara o scura; ricorda l’aspetto (la modalità di sistema lo elimina) | 1 anno |
| `bx_theme` | Cookie; visitatori che scelgono un tema cromatico; ricorda l’aspetto | 1 anno |
| `bx_lang` | Cookie; visitatori che scelgono la lingua del sito; ricorda la lingua | 1 anno |

<!-- cookie-notice -->
| `bx_consent` | Cookie; visitatori che salvano l’avviso; ricorda la versione e la scelta dei media esterni | 180 giorni |
<!-- /cookie-notice -->

| `__Host-bx_session` | Cookie; account che accedono; mantiene l’accesso autorizzato | Fino al termine della sessione del browser; limite di inattività del server di 12 ore |
| `bx_session` | Cookie; alias di sviluppo di __Host-bx_session per gli account che accedono via HTTP; mantiene l’accesso autorizzato | Fino al termine della sessione del browser; limite di inattività del server di 12 ore |
| `__Host-bx_remember` | Cookie; account che scelgono «ricordami» all’accesso; ripristina l’accesso autorizzato | Durata impostata dal gestore, 14 giorni per impostazione predefinita; rinnovata all’uso |
| `__Host-bx_customer` | Cookie; clienti che accedono all’area clienti, se il sito ne offre una; mantiene l’accesso autorizzato | Fino al termine della sessione del browser; limite di inattività del server di 12 ore |
| `bx_customer` | Cookie; alias di sviluppo del cookie dell’area clienti per i clienti che accedono via HTTP; mantiene l’accesso autorizzato | Fino al termine della sessione del browser; limite di inattività del server di 12 ore |
| `__Host-bx_customer_remember` | Cookie; clienti che scelgono «resta connesso» all’accesso all’area clienti; ripristina l’accesso autorizzato | Durata impostata dal gestore, 14 giorni per impostazione predefinita; rinnovata all’uso |
| `bx_admin_lang` | Memoria locale; visitatori dell’amministrazione che scelgono una lingua o seguono un link del sito con lingua; ricorda la lingua amministrativa | Fino alla rimozione o alla cancellazione della memoria del browser |
| `bx_admin_sidebar:*` | Memoria locale; visitatori dell’amministrazione che comprimono la barra laterale; ricorda la disposizione della navigazione | Fino alla rimozione o alla cancellazione della memoria del browser |
| `bx_admin_hints:*` | Memoria locale; personale connesso che apre o chiude suggerimenti; ricorda i suggerimenti aperti per account | Fino alla rimozione o alla cancellazione della memoria del browser |
| `bx_media_view:*` | Memoria locale; personale connesso che sceglie griglia o elenco dei media; ricorda la vista per account | Fino alla rimozione o alla cancellazione della memoria del browser |
| `bx_media_page_size:*` | Memoria locale; personale connesso che sceglie la dimensione delle pagine dei media; ricorda gli elementi per pagina e account (vecchia chiave Media) | Fino alla rimozione o alla cancellazione della memoria del browser |
| `bx_admin_list_page_size:*` | Memoria locale; quando il personale connesso modifica le impostazioni di un elenco; memorizza per elenco e account il numero di elementi per pagina e, se disponibili, la densità delle righe e le colonne nascoste | Fino alla rimozione o alla cancellazione della memoria del browser |
| `bx_listing_view` | Memoria locale; visitatori che scelgono griglia o elenco per blog o notizie; ricorda la presentazione | Fino alla rimozione o alla cancellazione della memoria del browser |

[DA COMPLETARE: documentare l’eccezione applicabile all’archiviazione oppure ottenere il consenso prima di qualsiasi archiviazione che lo richieda; includere eventuali cookie e archiviazioni aggiunti dalle estensioni del progetto.] È possibile rimuovere o limitare l’archiviazione tramite il browser. Bloccare i cookie necessari può impedire l’accesso; bloccare l’archiviazione delle preferenze può impedire che le scelte vengano ricordate. Il trattamento dei dati personali necessario si basa sull’articolo 6, paragrafo 1, lettera f), o sull’articolo 6, paragrafo 1, lettera b), quando necessario per il contratto; il trattamento basato sul consenso si fonda sull’articolo 6, paragrafo 1, lettera a).

## Caratteri tipografici e servizi aggiuntivi

L’applicazione standard fornisce i caratteri tipografici da questo sito web e non include tracker pubblicitari né servizi di misurazione dell’audience. I servizi a livello di hosting e le estensioni del progetto devono essere descritti separatamente, se utilizzati. [DA COMPLETARE, SE APPLICABILE: analisi effettivamente utilizzate, servizi incorporati, relativo consenso e informazioni sui destinatari.]

## Richieste di contatto e comunicazioni

Quando si utilizza il modulo di contatto o un altro canale offerto, trattiamo le informazioni fornite, tra cui nome, recapito, oggetto, messaggio, lingua e gli eventuali campi aggiuntivi del modulo, per gestire la richiesta e rispondere. I campi contrassegnati come obbligatori sono necessari per quel canale; senza di essi non è possibile inviare il modulo. Le altre informazioni sono facoltative. Evitare di inviare informazioni sensibili senza aver prima concordato un canale adeguato.

Per le richieste necessarie all’esecuzione di un contratto con l’interessato o per misure precontrattuali richieste da quest’ultimo, la base giuridica è l’articolo 6, paragrafo 1, lettera b). Per le altre richieste, si applica l’articolo 6, paragrafo 1, lettera f), in relazione al nostro interesse a rispondere alle comunicazioni. Gli obblighi legali di conservazione, ove applicabili, si fondano sull’articolo 6, paragrafo 1, lettera c). I messaggi possono essere memorizzati nell’applicazione e trasmessi al team responsabile tramite il nostro servizio di posta elettronica. Se abilitata, può essere inviata una conferma facoltativa. La cancellazione di un record dall’applicazione non comporta di per sé la cancellazione delle copie nelle caselle di posta o nei backup.

## Protezione da spam e uso improprio

Per limitare gli invii automatizzati, i messaggi duplicati e gli accessi non autorizzati, trattiamo dati di connessione, tempistiche delle richieste, token dei moduli, contatori e valori hash con chiave derivati dai dati del client e del messaggio. Tali valori hash non sono automaticamente anonimi. I controlli di sicurezza possono limitare, rifiutare o trattenere una richiesta per sottoporla a verifica. Se non è possibile inviare un messaggio legittimo, utilizzare un altro canale di contatto indicato sopra. La base giuridica è l’articolo 6, paragrafo 1, lettera f), per proteggere la disponibilità del servizio, gli account e i destinatari dagli abusi.

## Account invitati, accesso e verifica delle password

Per gli utenti invitati trattiamo identificativi dell’account, nomi, recapiti di lavoro, autorizzazioni, stato dell’account, dati di sessione ed eventi di sicurezza. I dati iniziali possono provenire da un amministratore autorizzato o dall’organizzazione che invita l’utente, anziché dall’utente stesso. I messaggi di invito e di reimpostazione della password vengono inviati all’indirizzo associato all’account. Le password e i token dei link sono conservati sotto forma di hash; la sessione identifica un utente autorizzato.

La base giuridica relativa all’account dipende dal rapporto effettivo: articolo 6, paragrafo 1, lettera b), quando il trattamento è necessario per un contratto con l’interessato, normativa applicabile in materia di lavoro ove pertinente e articolo 6, paragrafo 1, lettera f), per proteggere e amministrare l’accesso autorizzato. [DA COMPLETARE: rapporto applicabile, base giuridica esatta del trattamento dell’account, organizzazione di provenienza e conservazione; fornire ai destinatari dell’invito le informazioni richieste dall’articolo 14.]

Quando viene impostata o modificata una password, il controllo predefinito interroga Pwned Passwords, gestito da Superlative Enterprises Pty Ltd, Australia. Il nostro server invia solo i primi cinque caratteri dell’hash della password, non la password, l’hash completo o l’e-mail dell’account. Il fornitore riceve la richiesta del server e i relativi metadati di connessione; non si tratta di una connessione diretta dal browser dell’utente. La finalità è proteggere gli account dalle password compromesse note, sulla base dell’articolo 6, paragrafo 1, lettera f). [DA COMPLETARE: configurazione effettiva del servizio, luoghi del trattamento del fornitore e garanzie applicabili per eventuali trasferimenti internazionali.] Informazioni del fornitore: [Informativa sulla privacy di Pwned Passwords](https://haveibeenpwned.com/Privacy).

## Destinatari e trattamenti internazionali

I destinatari possono includere personale autorizzato, fornitori di hosting e posta elettronica e il fornitore del controllo delle password descritto sopra. Se un fornitore agisce come responsabile del trattamento, è necessario un accordo ai sensi dell’articolo 28. Le comunicazioni richieste dalla legge sono valutate separatamente. Se si utilizza un servizio di messaggistica di terzi offerto, anche tale servizio tratta i dati; sono disponibili in alternativa l’e-mail o il modulo di contatto.

[DA COMPLETARE: identificare l’effettivo fornitore di posta elettronica e gli altri destinatari, le relative finalità e i luoghi del trattamento, compreso qualsiasi servizio di messaggistica offerto. Per ogni trasferimento di dati personali al di fuori del SEE, indicare la decisione di adeguatezza applicabile o un altro meccanismo legittimo, come le garanzie applicabili ai sensi dell’articolo 46, e come ottenerne una copia. Non presumere che l’uso di hash da parte di un fornitore o un indirizzo di hosting nell’UE escluda trattamenti internazionali.]

## Conservazione e cancellazione

La conservazione dipende dalla finalità, dalle comunicazioni ancora in corso, dagli obblighi legali di conservazione e dalla necessità di accertare, esercitare o difendere diritti. Il seguente prospetto comprende anche le copie nelle caselle di posta e la conservazione limitata dei backup. [DA COMPLETARE: definire, giustificare e attuare i periodi effettivi prima della pubblicazione.]

| Dati | Periodo o criterio di cancellazione |
|---|---|
| Log di accesso, errori e sicurezza | [DA COMPLETARE: periodi effettivi e cancellazione.] |
| Richieste di contatto ordinarie e corrispondenza | [DA COMPLETARE: periodo successivo alla risoluzione definitiva; indicare gli eventuali obblighi di conservazione applicabili e l’ulteriore conservazione limitata.] |
| Spam in quarantena | Lo spam viene spostato nel cestino 30 giorni dopo la ricezione. Il ripristino fa ripartire il periodo di 30 giorni. Solo il gestore lo elimina definitivamente svuotando il cestino. |
| Record di posta non recapitata in coda | Cancellazione programmata dopo 90 giorni dalla creazione; non comprende la posta accettata né le copie nelle caselle. [DA COMPLETARE: confermare che il worker di pianificazione sia attivo in questa installazione e definire l’intervallo effettivo di pulizia.] |
| Account, inviti e record di reimpostazione | [DA COMPLETARE: ciclo di vita dell’account e cancellazione dei record utilizzati, scaduti o revocati; la scadenza di un link non equivale alla cancellazione.] |
| Sessioni, caselle di posta e backup | [DA COMPLETARE: pulizia lato server, periodi di conservazione delle caselle, rotazione dei backup e gestione dei dati cancellati ripristinati.] |

## I tuoi diritti

Alle condizioni applicabili, è possibile richiedere l’accesso, la rettifica, la cancellazione e la limitazione del trattamento ai sensi degli articoli da 15 a 18 del GDPR. L’articolo 20 prevede la portabilità dei dati per i trattamenti automatizzati pertinenti basati sul consenso o sul contratto. Se il trattamento si basa sul consenso, è possibile revocarlo per il futuro senza pregiudicare la liceità del trattamento precedente. Contattare il titolare usando i recapiti sopra indicati; in genere le richieste ricevono risposta entro un mese, con una proroga motivata ove consentita dall’articolo 12.

**Diritto di opposizione:** ai sensi dell’articolo 21, è possibile opporsi, per motivi connessi alla propria situazione particolare, al trattamento basato sul legittimo interesse. In tal caso interromperemo il trattamento, salvo che sussistano i presupposti di legge per proseguirlo, compresi motivi cogenti prevalenti o la tutela di pretese giuridiche.

## Reclami e decisioni automatizzate

Ai sensi dell’articolo 77, è possibile presentare un reclamo a un’autorità di controllo per la protezione dei dati, in particolare nello Stato membro della propria residenza abituale, del luogo di lavoro o della presunta violazione. [DA COMPLETARE: nome e sito web dell’autorità competente.] Non è necessario contattarci prima.

[CONFERMA DELL’OPERATORE: le funzioni di questa installazione non adottano decisioni basate unicamente su un trattamento automatizzato che producano effetti giuridici o incidano in modo analogo significativamente sull’interessato ai sensi dell’articolo 22.] I filtri antiabuso e i controlli delle password prendono decisioni tecniche di sicurezza; eventuali profilazioni specifiche del progetto o decisioni automatizzate significative richiedono una valutazione separata e informazioni aggiuntive. Riesaminare questa informativa ogni volta che cambiano i servizi o i trattamenti.

<!-- section:newsletter -->

## Newsletter

Inviamo novità via e-mail solo con il suo consenso (articolo 6, paragrafo 1, lettera a del GDPR). Trattiamo indirizzo e-mail, nome facoltativo, lingua e argomenti scelti. La doppia conferma richiede di confermare il link nel nostro messaggio di conferma prima di ricevere la newsletter.

Può modificare o rimuovere il suo nome nel centro preferenze. Dopo la disiscrizione, il nome viene conservato finché viene conservato il record di iscrizione; la cancellazione del record elimina anche il nome.

Il registro del consenso conserva richiesta, conferma e revoca, data e ora, finalità, lingua, fonte e versione del testo del consenso (impronta del testo esatto mostrato). Registra anche le modifiche agli argomenti. Non contiene indirizzo IP, agente utente o relative impronte.

Utilizziamo l’indirizzo fino alla revoca. Le iscrizioni non confermate vengono spostate nel cestino 14 giorni dopo l’ultima e-mail di conferma; le iscrizioni web senza e-mail inviata dopo 7 giorni, le importazioni equivalenti dopo 56 giorni. L’operatore le elimina poi definitivamente dal cestino. Per le iscrizioni confermate almeno una volta, la prova del consenso resta conservata dopo la revoca fino alla cancellazione. [DA COMPLETARE: Definire e applicare il periodo di conservazione delle prove dopo la revoca e confermare il funzionamento dello scheduler di pulizia.]

Ogni newsletter contiene un link di disiscrizione con un clic e un link al centro preferenze per modificare lingua e argomenti o revocare il consenso. La revoca non pregiudica la liceità del trattamento precedente. Non misuriamo aperture o clic della newsletter.

Responsabile dell’invio/relay: {{operator.public.details.hostingProvider}}. [DA COMPLETARE: Verificare il fornitore di posta effettivo, il contratto di trattamento, i luoghi e le garanzie per trasferimenti fuori dal SEE; sostituire il fornitore se diverso dall’hosting.]

<!-- /section:newsletter -->

<!-- section:customers -->

## Account cliente

Alla registrazione memorizziamo il Suo indirizzo e-mail, il nome facoltativo, la lingua e la data di registrazione per gestire il Suo account (art. 6, par. 1, lett. b RGPD). L’hash della password viene memorizzato solo dopo la conferma dell’indirizzo e la scelta della password; gli orari di accesso vengono registrati quando accede. Un cookie di sessione strettamente necessario mantiene l’accesso.

Una registrazione non confermata viene spostata nel cestino dopo 14 giorni. Il ripristino avvia un nuovo periodo di conferma di 14 giorni. Lo spostamento nel cestino non cancella i dati dell’account. Conserviamo i dati finché il gestore non li elimina definitivamente dal cestino; può contattarci per richiederne la cancellazione. Nessuna regola programmata elimina un account.

### Indirizzi salvati

Conserviamo gli indirizzi postali e i numeri di telefono facoltativi per consentirle di gestire la rubrica.

Può scaricare questi dati e rimuovere singoli indirizzi. La chiusura dell’account elimina la scheda cliente e gli indirizzi salvati.

<!-- /section:customers -->

<!-- section:comments -->

## Commenti agli articoli

Quando commenta, trattiamo il nome, l’indirizzo e-mail se è ospite, il testo e l’orario di invio. Per i clienti associamo il commento all’account senza copiarvi l’indirizzo e-mail. Moderiamo per consentire il confronto e prevenire abusi sulla base del nostro legittimo interesse, art. 6, par. 1, lett. f del GDPR. Dopo l’approvazione pubblichiamo nome, testo e orario; l’e-mail dell’ospite e gli identificativi dell’account non sono mai pubblici. Non memorizziamo indirizzi IP né hash IP con il commento.

I commenti, compreso l’indirizzo e-mail dell’ospite, restano fino all’eliminazione del commento da parte del gestore. Chiudere i commenti o spostarli nello spam o nel cestino non cancella i dati. Può opporsi al trattamento, chiedere accesso, rettifica o cancellazione, oppure segnalare un commento tramite i contatti di questa informativa.

<!-- /section:comments -->
