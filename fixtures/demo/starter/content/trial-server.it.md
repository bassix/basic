---
{"title": "Una prova generale prima di andare online", "slug": "una-prova-generale-prima-di-andare-online", "excerpt": "La messa online di un sito si può provare su un server che poi si butta via. La nostra prova prima della versione 3.9 ha fatto emergere difetti che altrimenti si sarebbero visti solo a sito avviato.", "imageAlt": "Un piccolo computer grigio dall’aspetto semplice, da solo su un tavolo bianco. Vi è collegato un unico cavo di rete arancione e sullo sfondo, fuori fuoco, ci sono grandi armadi per server."}
---
Quando un sito va online per la prima volta, l’intoppo arriva quasi sempre da un punto a cui nessuno aveva pensato. Per questo, prima che uscisse la versione 3.9, abbiamo percorso tutta la strada là dove un guasto non costa nulla: su un server che poi si butta via.

## Un server usa e getta

Il server di prova è una macchina virtuale, cioè un computer che esiste soltanto come programma su un altro computer con Linux e che può tornare a uno stato salvato. Su questo server mette online il suo sito come farebbe su uno a noleggio, poi provoca di proposito ciò che a un sito prima o poi capita, dall’aggiornamento difettoso alla perdita dell’intero server. I passaggi si trovano nella guida `docs/setup/trial-server.md`, in inglese, fornita con basic.

## Che cosa ha trovato la nostra prova

Avevamo un backup e non siamo riusciti a ripristinarlo. Docker, il programma che fa girare il sito sul server, ora scrive in minuscolo un messaggio che basic si aspettava con l’iniziale maiuscola. Il ripristino sarebbe fallito allo stesso modo su qualunque server con quella versione di Docker. La versione 3.9 accetta entrambe le forme.

Quando abbiamo inviato una richiesta di contatto di prova, la notifica è partita verso un indirizzo inventato, preso dai dati iniziali che ogni nuovo sito porta con sé. Un vero fornitore di posta avrebbe rifiutato il messaggio e nessuno avrebbe saputo della richiesta. Per questo inserire i suoi indirizzi è ora un passaggio a sé nelle guide, prima che arrivi il primo visitatore.

## Quanto tempo ci vuole

A server già predisposto, la prima messa online del sito ha richiesto 3 minuti e 40 secondi, un normale aggiornamento circa un minuto e mezzo. Quando il server è andato perso, sono passati poco meno di dieci minuti da un server sostitutivo vuoto alla prima pagina del vecchio sito, con i comandi già pronti.
