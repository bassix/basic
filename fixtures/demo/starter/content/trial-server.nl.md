---
{"title": "Eerst proefdraaien, dan live gaan", "slug": "eerst-proefdraaien-dan-live-gaan", "excerpt": "Live gaan met een website kunt u oefenen op een server die u daarna weggooit. Onze proef vóór versie 3.9 bracht fouten aan het licht die anders pas in gebruik waren opgevallen.", "imageAlt": "Een kleine, eenvoudige grijze computer staat alleen op een witte tafel. Er zit één oranje netwerkkabel in en op de achtergrond staan grote serverkasten, onscherp."}
---
Gaat een website voor het eerst live, dan hapert het meestal op een plek waar niemand aan had gedacht. Voordat versie 3.9 uitkwam, hebben we de hele weg daarom afgelegd waar een fout niets kost: op een server die u daarna weggooit.

## Een server om weg te gooien

De proefserver is een virtuele machine: een computer die alleen als programma op een computer met Linux bestaat en die u kunt terugzetten naar een opgeslagen toestand. U zet uw website erop live zoals op een gehuurde server en laat daarna met opzet gebeuren wat een website vroeg of laat overkomt, van een update met een fout erin tot het verlies van de hele server. De stappen staan in de Engelstalige handleiding `docs/setup/trial-server.md`, die bij basic wordt meegeleverd.

## Wat onze proef aan het licht bracht

We hadden een back-up en konden die niet terugzetten. Docker, het programma waarin de website op de server draait, schrijft een van zijn meldingen tegenwoordig met kleine letters, terwijl basic een hoofdletter verwachtte. Zo zou het terugzetten op elke server met die Docker-versie zijn mislukt. Versie 3.9 begrijpt beide schrijfwijzen.

Toen we bij wijze van proef een contactaanvraag verstuurden, ging de melding daarover naar een verzonnen adres uit de startgegevens die elke nieuwe website meekrijgt. Een echte mailprovider had het bericht geweigerd en niemand had van de aanvraag gehoord. Daarom is het invullen van uw eigen adressen in de handleidingen nu een aparte stap, vóór de eerste bezoeker.

## Hoelang het duurt

Toen de server was ingericht, duurde het 3 minuten en 40 seconden voordat de website voor het eerst live stond, en een gewone update kostte ongeveer anderhalve minuut. Na het verlies van de server zat er net geen tien minuten tussen een lege vervangende server en de eerste pagina van de oude website, met opdrachten die al klaarlagen.
