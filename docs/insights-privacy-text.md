# Privacy text for the usage statistics

The administrator sees this proposal in Settings › Security before enabling usage statistics. The shipped privacy template includes it automatically only while counting is on, using the saved retention and privacy-signal choice. Its runtime source is `content/insights-privacy.json`. Project overrides and published own privacy revisions remain unchanged: add and adapt this block in every published language yourself. Switching off preserves stored counts; remove or adapt the description in your own policy accordingly. The text is a model, not legal advice: it names the legal basis and section 25 TDDDG as the operator’s own assessment and promises neither anonymity of the data nor an exemption from consent.

Per language, three changes: replace the paragraph of the section on fonts and additional services, add the section before the section on contact requests, and add the row to the retention table.

## English (`en`)

Replace the paragraph of the fonts section with:

```text
The standard application delivers its fonts from this website and includes no advertising trackers and no third-party audience-measurement service; the cookieless visit counting of this website is described in the next section. Hosting-level services and project extensions must be described separately if used. [TO COMPLETE IF APPLICABLE: actual analytics, embedded services and their consent and recipient information.]
```

Then add the section:

```markdown
## Audience measurement

To understand which pages are used and where visitors come from, we count visits without cookies and without storing anything on your device. A small script of this website sends, for each page you open, the page address without query string and fragment and, for the first page of a visit, the host name of the website that referred you. The server briefly uses the network part of your IP address (for IPv4 the first three blocks, for IPv6 the first three groups) and a coarse device class (desktop, mobile or automated client) to form a pseudonymous identifier with a secret key that is renewed every day. The identifier and the key exist only in the temporary cache of the server until the end of the day, so that a visit is counted once per day; they are not written to the database, logs or backups and cannot be linked across days. The same identifier also limits, for one minute, how many messages one network may send.

Only daily totals are stored: visitors, page views, pages, referring host names and requested addresses that do not exist (404). They contain no IP address, no browser identification, no query string and no user identifier. Visitors whose browser sends Global Privacy Control or Do Not Track are not counted; automated clients are not counted at all. The totals are deleted after 400 days.

The legal basis is Article 6(1)(f) GDPR, our interest in knowing how the website is used and in improving it; you can object at any time under Article 21 as described below. Because a script in your browser reads the referring page, section 25 TDDDG may apply to this counting as well. This model promises neither anonymity of the data nor an exemption from consent. [OPERATOR TO CONFIRM: your own assessment of the legal basis and of section 25 TDDDG for the visit counting; if in doubt, switch off counting in the website settings or obtain consent first. In the standard privacy policy, this section is shown automatically only while counting is enabled.]
```

Then add to the retention table:

```markdown
| Usage statistics (daily totals) | Deletion after 400 days by the scheduled cleanup. [TO COMPLETE: confirm that the scheduler worker runs in this deployment.] |
```

## German (`de`)

Replace the paragraph of the fonts section with:

```text
Die Standardanwendung liefert ihre Schriftarten von dieser Website aus und enthält keine Werbetracker und keinen Reichweitenmessdienst eines Dritten; die cookiefreie Besuchszählung dieser Website ist im nächsten Abschnitt beschrieben. Dienste der Hostingumgebung und Projekterweiterungen sind bei Nutzung gesondert zu beschreiben. [SOWEIT EINSCHLÄGIG ZU ERGÄNZEN: Tatsächliche Analysedienste, eingebundene Dienste sowie deren Einwilligungs- und Empfängerinformationen.]
```

Then add the section:

```markdown
## Reichweitenmessung

Um zu verstehen, welche Seiten genutzt werden und woher Besucher kommen, zählen wir Besuche ohne Cookies und ohne etwas auf Ihrem Endgerät zu speichern. Ein kleines Skript dieser Website sendet für jede geöffnete Seite die Seitenadresse ohne Query-String und Fragment und, für die erste Seite eines Besuchs, den Hostnamen der verweisenden Website. Der Server verwendet kurzzeitig den Netzwerkteil Ihrer IP-Adresse (bei IPv4 die ersten drei Blöcke, bei IPv6 die ersten drei Gruppen) und eine grobe Geräteklasse (Desktop, Mobilgerät oder automatisierter Client), um mit einem täglich erneuerten geheimen Schlüssel eine pseudonyme Kennung zu bilden. Kennung und Schlüssel liegen nur im temporären Cache des Servers bis zum Ende des Tages, damit ein Besuch einmal pro Tag gezählt wird; sie werden weder in die Datenbank noch in Protokolle oder Sicherungen geschrieben und lassen sich nicht über mehrere Tage verknüpfen. Dieselbe Kennung begrenzt außerdem eine Minute lang, wie viele Nachrichten ein Netzwerk senden darf.

Gespeichert werden nur Tagessummen: Besucher, Seitenaufrufe, Seiten, verweisende Hostnamen und aufgerufene Adressen, die nicht existieren (404). Sie enthalten keine IP-Adresse, keine Browserkennung, keinen Query-String und keine Benutzerkennung. Besucher, deren Browser Global Privacy Control oder Do Not Track sendet, werden nicht gezählt; automatisierte Clients werden gar nicht gezählt. Die Summen werden nach 400 Tagen gelöscht.

Rechtsgrundlage ist Art. 6 Abs. 1 Buchst. f DSGVO, unser Interesse zu wissen, wie die Website genutzt wird, und sie zu verbessern; Sie können nach Art. 21 jederzeit widersprechen, wie unten beschrieben. Weil ein Skript in Ihrem Browser die verweisende Seite ausliest, kann auch § 25 TDDDG für diese Zählung gelten. Dieses Muster verspricht weder Anonymität der Daten noch eine Ausnahme von der Einwilligung. [VOM BETREIBER ZU BESTÄTIGEN: Prüfen Sie die Rechtsgrundlage und § 25 TDDDG für die Besuchszählung selbst. Schalten Sie die Zählung im Zweifel in den Website-Einstellungen aus oder holen Sie zuerst eine Einwilligung ein. In der Standard-Datenschutzerklärung wird dieser Abschnitt automatisch nur bei eingeschalteter Zählung angezeigt.]
```

Then add to the retention table:

```markdown
| Nutzungsstatistik (Tagessummen) | Löschung nach 400 Tagen durch die geplante Bereinigung. [ZU ERGÄNZEN: bestätigen, dass der Scheduler-Worker in dieser Umgebung läuft.] |
```

## Polish (`pl`)

Replace the paragraph of the fonts section with:

```text
Standardowa aplikacja udostępnia czcionki z tej witryny i nie zawiera reklamowych narzędzi śledzących ani usługi pomiaru oglądalności podmiotu trzeciego; zliczanie odwiedzin tej witryny bez plików cookie opisano w następnej sekcji. Usługi na poziomie hostingu i rozszerzenia projektu należy opisać osobno, jeśli są używane. [DO UZUPEŁNIENIA, JEŚLI DOTYCZY: faktycznie używane narzędzia analityczne, osadzone usługi, informacje o zgodzie i odbiorcach.]
```

Then add the section:

```markdown
## Pomiar oglądalności

Aby wiedzieć, które strony są używane i skąd przychodzą odwiedzający, zliczamy odwiedziny bez plików cookie i bez zapisywania czegokolwiek na Twoim urządzeniu. Mały skrypt tej witryny wysyła dla każdej otwieranej strony jej adres bez ciągu zapytania i fragmentu oraz, dla pierwszej strony wizyty, nazwę hosta witryny, z której przyszedłeś. Serwer na krótko wykorzystuje część sieciową Twojego adresu IP (w IPv4 trzy pierwsze bloki, w IPv6 trzy pierwsze grupy) oraz ogólną klasę urządzenia (komputer, urządzenie mobilne lub klient automatyczny), aby za pomocą tajnego klucza odnawianego codziennie utworzyć pseudonimowy identyfikator. Identyfikator i klucz istnieją wyłącznie w tymczasowej pamięci podręcznej serwera do końca dnia, aby wizyta była liczona raz dziennie; nie są zapisywane w bazie danych, dziennikach ani kopiach zapasowych i nie można ich powiązać między dniami. Ten sam identyfikator ogranicza też przez minutę liczbę wiadomości, które może wysłać jedna sieć.

Zapisywane są wyłącznie sumy dzienne: odwiedzający, wyświetlenia stron, strony, nazwy hostów odsyłających oraz żądane adresy, które nie istnieją (404). Nie zawierają adresu IP, identyfikacji przeglądarki, ciągu zapytania ani identyfikatora użytkownika. Odwiedzający, których przeglądarka wysyła Global Privacy Control lub Do Not Track, nie są liczeni; klienty automatyczne nie są liczone wcale. Sumy są usuwane po 400 dniach.

Podstawą prawną jest art. 6 ust. 1 lit. f RODO, czyli nasz interes w wiedzy o tym, jak witryna jest używana, i w jej ulepszaniu; możesz w każdej chwili wnieść sprzeciw na podstawie art. 21, jak opisano poniżej. Ponieważ skrypt w Twojej przeglądarce odczytuje stronę odsyłającą, do tego zliczania może mieć zastosowanie również § 25 TDDDG. Ten wzór nie obiecuje ani anonimowości danych, ani zwolnienia z obowiązku uzyskania zgody. [DO POTWIERDZENIA PRZEZ OPERATORA: własna ocena podstawy prawnej i § 25 TDDDG dla zliczania odwiedzin; w razie wątpliwości należy wyłączyć zliczanie w ustawieniach witryny lub najpierw uzyskać zgodę. W standardowej polityce prywatności ta sekcja jest wyświetlana automatycznie tylko wtedy, gdy zliczanie jest włączone.]
```

Then add to the retention table:

```markdown
| Statystyki użycia (sumy dzienne) | Usunięcie po 400 dniach przez zaplanowane czyszczenie. [DO UZUPEŁNIENIA: potwierdź, że worker harmonogramu działa w tym wdrożeniu.] |
```

## French (`fr`)

Replace the paragraph of the fonts section with:

```text
L’application standard fournit ses polices depuis ce site web et n’intègre aucun traceur publicitaire ni service tiers de mesure d’audience ; le comptage des visites de ce site, sans cookies, est décrit dans la section suivante. Les services au niveau de l’hébergement et les extensions du projet doivent être décrits séparément s’ils sont utilisés. [À COMPLÉTER SI APPLICABLE : services d’analyse réels, services intégrés, consentement et informations sur les destinataires.]
```

Then add the section:

```markdown
## Mesure d’audience

Pour savoir quelles pages sont utilisées et d’où viennent les visiteurs, nous comptons les visites sans cookies et sans rien enregistrer sur votre appareil. Un petit script de ce site envoie, pour chaque page ouverte, l’adresse de la page sans chaîne de requête ni fragment et, pour la première page d’une visite, le nom d’hôte du site qui vous a renvoyé. Le serveur utilise brièvement la partie réseau de votre adresse IP (pour IPv4 les trois premiers blocs, pour IPv6 les trois premiers groupes) et une classe d’appareil grossière (ordinateur, mobile ou client automatisé) pour former un identifiant pseudonyme avec une clé secrète renouvelée chaque jour. L’identifiant et la clé n’existent que dans le cache temporaire du serveur jusqu’à la fin de la journée, afin qu’une visite soit comptée une fois par jour ; ils ne sont écrits ni dans la base de données, ni dans les journaux, ni dans les sauvegardes et ne peuvent pas être reliés d’un jour à l’autre. Le même identifiant limite aussi, pendant une minute, le nombre de messages qu’un réseau peut envoyer.

Seuls des totaux quotidiens sont enregistrés : visiteurs, pages vues, pages, noms d’hôte de provenance et adresses demandées qui n’existent pas (404). Ils ne contiennent ni adresse IP, ni identification du navigateur, ni chaîne de requête, ni identifiant d’utilisateur. Les visiteurs dont le navigateur envoie Global Privacy Control ou Do Not Track ne sont pas comptés ; les clients automatisés ne sont pas comptés du tout. Les totaux sont supprimés après 400 jours.

La base juridique est l’article 6, paragraphe 1, point f, du RGPD, notre intérêt à savoir comment le site est utilisé et à l’améliorer ; vous pouvez vous opposer à tout moment au titre de l’article 21, comme décrit ci-dessous. Comme un script de votre navigateur lit la page de provenance, le § 25 TDDDG peut s’appliquer aussi à ce comptage. Ce modèle ne promet ni l’anonymat des données ni une exemption de consentement. [À CONFIRMER PAR L’EXPLOITANT : votre propre appréciation de la base juridique et du § 25 TDDDG pour le comptage des visites ; en cas de doute, désactivez le comptage dans les paramètres du site ou obtenez d’abord un consentement. Dans la politique de confidentialité standard, cette section s’affiche automatiquement uniquement lorsque le comptage est activé.]
```

Then add to the retention table:

```markdown
| Statistiques d’utilisation (totaux quotidiens) | Suppression après 400 jours par le nettoyage planifié. [À COMPLÉTER : confirmer que le worker du planificateur fonctionne dans ce déploiement.] |
```

## Spanish (`es`)

Replace the paragraph of the fonts section with:

```text
La aplicación estándar sirve sus fuentes desde este sitio web y no incluye rastreadores publicitarios ni servicios de medición de audiencia de terceros; el recuento de visitas de este sitio, sin cookies, se describe en la sección siguiente. Si se utilizan servicios del proveedor de alojamiento o extensiones del proyecto, deben describirse por separado. [COMPLETAR SI PROCEDE: analítica real, servicios integrados y la información sobre consentimiento y destinatarios.]
```

Then add the section:

```markdown
## Medición de audiencia

Para saber qué páginas se usan y de dónde llegan los visitantes, contamos las visitas sin cookies y sin guardar nada en su dispositivo. Un pequeño script de este sitio envía, por cada página que abre, la dirección de la página sin cadena de consulta ni fragmento y, para la primera página de una visita, el nombre de host del sitio que le remitió. El servidor usa brevemente la parte de red de su dirección IP (en IPv4 los tres primeros bloques, en IPv6 los tres primeros grupos) y una clase de dispositivo aproximada (ordenador, móvil o cliente automatizado) para formar un identificador seudónimo con una clave secreta que se renueva cada día. El identificador y la clave existen solo en la caché temporal del servidor hasta el final del día, para que una visita se cuente una vez al día; no se escriben en la base de datos, en los registros ni en las copias de seguridad y no pueden vincularse entre días. El mismo identificador limita además, durante un minuto, cuántos mensajes puede enviar una red.

Solo se guardan totales diarios: visitantes, páginas vistas, páginas, nombres de host de procedencia y direcciones solicitadas que no existen (404). No contienen dirección IP, identificación del navegador, cadena de consulta ni identificador de usuario. No se cuentan los visitantes cuyo navegador envía Global Privacy Control o Do Not Track; los clientes automatizados no se cuentan en absoluto. Los totales se eliminan a los 400 días.

La base jurídica es el artículo 6, apartado 1, letra f, del RGPD, nuestro interés en saber cómo se usa el sitio y en mejorarlo; puede oponerse en cualquier momento conforme al artículo 21, como se describe más abajo. Como un script de su navegador lee la página de procedencia, el § 25 TDDDG también puede aplicarse a este recuento. Este modelo no promete ni el anonimato de los datos ni una exención del consentimiento. [COMPLETAR POR EL OPERADOR: su propia valoración de la base jurídica y del § 25 TDDDG para el recuento de visitas; en caso de duda, desactive el recuento en los ajustes del sitio u obtenga antes el consentimiento. En la política de privacidad estándar, esta sección se muestra automáticamente solo mientras el recuento está activado.]
```

Then add to the retention table:

```markdown
| Estadísticas de uso (totales diarios) | Supresión a los 400 días mediante la limpieza programada. [COMPLETAR: confirmar que el worker del planificador se ejecuta en este despliegue.] |
```

## Dutch (`nl`)

Replace the paragraph of the fonts section with:

```text
De standaardapplicatie levert de lettertypen vanaf deze website en bevat geen reclametrackers of publieksmetingsdienst van derden; de cookieloze bezoekerstelling van deze website wordt in de volgende sectie beschreven. Hostingdiensten en projectuitbreidingen moeten afzonderlijk worden beschreven als ze worden gebruikt. [INVULLEN INDIEN VAN TOEPASSING: daadwerkelijke analyse, ingesloten diensten en informatie over toestemming en ontvangers.]
```

Then add the section:

```markdown
## Bezoekersmeting

Om te begrijpen welke pagina’s worden gebruikt en waar bezoekers vandaan komen, tellen we bezoeken zonder cookies en zonder iets op uw apparaat op te slaan. Een klein script van deze website stuurt voor elke geopende pagina het paginaadres zonder queryreeks en fragment en, voor de eerste pagina van een bezoek, de hostnaam van de website die u doorverwees. De server gebruikt kortstondig het netwerkdeel van uw IP-adres (bij IPv4 de eerste drie blokken, bij IPv6 de eerste drie groepen) en een grove apparaatklasse (desktop, mobiel of geautomatiseerde client) om met een dagelijks vernieuwde geheime sleutel een pseudonieme identificatie te vormen. De identificatie en de sleutel bestaan alleen in de tijdelijke cache van de server tot het einde van de dag, zodat een bezoek één keer per dag wordt geteld; ze worden niet naar de database, logbestanden of back-ups geschreven en kunnen niet over dagen heen worden gekoppeld. Dezelfde identificatie beperkt bovendien gedurende een minuut hoeveel berichten één netwerk mag sturen.

Alleen dagtotalen worden opgeslagen: bezoekers, paginaweergaven, pagina’s, verwijzende hostnamen en opgevraagde adressen die niet bestaan (404). Ze bevatten geen IP-adres, geen browseridentificatie, geen queryreeks en geen gebruikersidentificatie. Bezoekers van wie de browser Global Privacy Control of Do Not Track verzendt, worden niet geteld; geautomatiseerde clients worden helemaal niet geteld. De totalen worden na 400 dagen verwijderd.

De rechtsgrondslag is artikel 6, lid 1, onder f, AVG, ons belang om te weten hoe de website wordt gebruikt en om haar te verbeteren; u kunt op grond van artikel 21 altijd bezwaar maken, zoals hieronder beschreven. Omdat een script in uw browser de verwijzende pagina uitleest, kan ook § 25 TDDDG op deze telling van toepassing zijn. Dit model belooft noch anonimiteit van de gegevens, noch een vrijstelling van toestemming. [DOOR DE EXPLOITANT TE BEVESTIGEN: uw eigen beoordeling van de rechtsgrondslag en van § 25 TDDDG voor de bezoekerstelling; schakel bij twijfel de telling uit in de website-instellingen of vraag eerst toestemming. In de standaardprivacyverklaring wordt deze sectie automatisch alleen weergegeven zolang de telling aan staat.]
```

Then add to the retention table:

```markdown
| Gebruiksstatistieken (dagtotalen) | Verwijdering na 400 dagen door de geplande opschoning. [INVULLEN: bevestigen dat de scheduler-worker in deze omgeving draait.] |
```

## Italian (`it`)

Replace the paragraph of the fonts section with:

```text
L’applicazione standard fornisce i caratteri tipografici da questo sito web e non include tracker pubblicitari né servizi di terzi per la misurazione dell’audience; il conteggio delle visite di questo sito, senza cookie, è descritto nella sezione successiva. I servizi a livello di hosting e le estensioni del progetto devono essere descritti separatamente, se utilizzati. [DA COMPLETARE, SE APPLICABILE: analisi effettivamente utilizzate, servizi incorporati, relativo consenso e informazioni sui destinatari.]
```

Then add the section:

```markdown
## Misurazione dell’audience

Per capire quali pagine vengono usate e da dove arrivano i visitatori, contiamo le visite senza cookie e senza memorizzare nulla sul Suo dispositivo. Un piccolo script di questo sito invia, per ogni pagina aperta, l’indirizzo della pagina senza stringa di query né frammento e, per la prima pagina di una visita, il nome host del sito che L’ha rinviata. Il server usa brevemente la parte di rete del Suo indirizzo IP (per IPv4 i primi tre blocchi, per IPv6 i primi tre gruppi) e una classe di dispositivo approssimativa (computer, dispositivo mobile o client automatizzato) per formare un identificativo pseudonimo con una chiave segreta rinnovata ogni giorno. L’identificativo e la chiave esistono solo nella cache temporanea del server fino alla fine della giornata, in modo che una visita sia contata una volta al giorno; non vengono scritti nel database, nei log o nei backup e non possono essere collegati tra giorni diversi. Lo stesso identificativo limita inoltre, per un minuto, quanti messaggi può inviare una rete.

Vengono memorizzati solo totali giornalieri: visitatori, visualizzazioni di pagina, pagine, nomi host di provenienza e indirizzi richiesti che non esistono (404). Non contengono indirizzo IP, identificazione del browser, stringa di query né identificativo utente. I visitatori il cui browser invia Global Privacy Control o Do Not Track non vengono contati; i client automatizzati non vengono contati affatto. I totali vengono cancellati dopo 400 giorni.

La base giuridica è l’articolo 6, paragrafo 1, lettera f, del GDPR, il nostro interesse a sapere come viene usato il sito e a migliorarlo; può opporsi in qualsiasi momento ai sensi dell’articolo 21, come descritto più avanti. Poiché uno script nel Suo browser legge la pagina di provenienza, anche il § 25 TDDDG può applicarsi a questo conteggio. Questo modello non promette né l’anonimato dei dati né un’esenzione dal consenso. [DA CONFERMARE A CURA DELL’OPERATORE: la Sua valutazione della base giuridica e del § 25 TDDDG per il conteggio delle visite; in caso di dubbio disattivi il conteggio nelle impostazioni del sito o ottenga prima il consenso. Nell’informativa sulla privacy standard, questa sezione viene mostrata automaticamente solo mentre il conteggio è attivo.]
```

Then add to the retention table:

```markdown
| Statistiche di utilizzo (totali giornalieri) | Cancellazione dopo 400 giorni tramite la pulizia pianificata. [DA COMPLETARE: confermare che il worker dello scheduler è attivo in questo deployment.] |
```
