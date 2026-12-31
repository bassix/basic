<!-- Template, not legal advice. Adapt to the operator and obtain qualified legal review before publication. -->

# Datenschutzerklärung

Diese Vorlage erläutert die Standardverarbeitung von {{site.siteName}} nach der DSGVO für einen in Deutschland ansässigen Betreiber. Vor der Veröffentlichung sind alle markierten Felder zu ergänzen und die Angaben an Hosting, E-Mail-Dienste, Zwecke und tatsächliche Löschverfahren anzupassen. Leere Betreiberfelder ersetzen keine Pflichtinformationen.

## Verantwortlicher und Datenschutzkontakt

| Angabe | Inhalt |
|---|---|
| Verantwortlicher | {{operator.public.legalName}} |
| Straße und Hausnummer | {{operator.public.address.street}} {{operator.public.address.houseNumber}} {{operator.public.address.addressSuffix}} |
| Postleitzahl und Ort | {{operator.public.address.postalCode}} {{operator.public.address.city}} |
| Land | {{operator.public.address.countryCode}} |
| Datenschutzbeauftragter, falls benannt | {{operator.public.details.dpoName}} |
| E-Mail | {{operator.public.email}} |
| Telefon | {{operator.public.phone}} |
| Handy | {{operator.public.mobile}} |
| WhatsApp, sofern angeboten | {{operator.public.whatsapp}} |

Die elektronischen Kontaktdaten werden zum Schutz vor automatisiertem Auslesen maskiert übertragen und nach dem Laden der Seite mit JavaScript angezeigt. [FALLS EINSCHLÄGIG ZU ERGÄNZEN: Kontaktdaten eines benannten Datenschutzbeauftragten.]

## Hosting und Server-Logfiles

Zur Auslieferung der Website und zur Abwehr von Angriffen verarbeitet die Infrastruktur Verbindungsdaten, darunter IP-Adresse, Anfragemethode, aufgerufener Pfad, Antwortstatus und technische Zeitangaben. Je nach Betriebsumgebung kann die protokollierte Adresse eine Verbindungsadresse des Proxys oder eine Besucheradresse sein. Die Verarbeitung von IP-Adressen ist nicht automatisch anonym. Die tatsächlichen Protokollfelder und Löschfristen werden unten angegeben.

Rechtsgrundlage ist Art. 6 Abs. 1 lit. f DSGVO: unser Interesse am sicheren und zuverlässigen Betrieb. Das Standardformat der Zugriffsprotokolle lässt Abfrageparameter weg; weitere Hosting-, Fehler- und Sicherheitsprotokolle hängen von der tatsächlichen Umgebung ab.

| Angabe | Inhalt |
|---|---|
| Hosting-Anbieter | {{operator.public.details.hostingProvider}} |
| Hosting-Land | {{operator.public.details.hostingCountry}} |
| Tatsächliche Protokolle, Datenfelder und Aufbewahrung | [ZU ERGÄNZEN: Je Protokollziel die Datenfelder, begründete Aufbewahrungsfrist und das Löschverfahren.] |

## Cookies und lokaler Speicher

Die Standardanwendung speichert die folgenden Informationen für Einstellungen oder berechtigte Zugriffe. § 25 TDDDG gilt auch für lokalen Speicher und nicht nur für Cookies. Für eine ausdrücklich gewünschte Funktion unbedingt erforderliche Zugriffe können unter § 25 Abs. 2 Nr. 2 TDDDG fallen; andernfalls ist vorherige Einwilligung erforderlich. Ob die Ausnahme eine dauerhafte Präferenzspeicherung erfasst, ist anhand der konkreten Funktion und Speicherdauer zu prüfen. Allein der Verzicht auf Werbung begründet keine pauschale Einwilligungsfreiheit.

| Name | Zweck und Auslöser | Speicherdauer |
|---|---|---|
| `bx_scheme` | Cookie; Besuchende wählen hell oder dunkel; merkt sich das Erscheinungsbild (System löscht es) | 1 Jahr |
| `bx_theme` | Cookie; Besuchende wählen ein Farbthema; merkt sich das Erscheinungsbild | 1 Jahr |
| `bx_lang` | Cookie; Besuchende wählen eine Website-Sprache; merkt sich die Sprache | 1 Jahr |

<!-- cookie-notice -->
| `bx_consent` | Cookie; Besuchende speichern den Hinweis; merkt sich Hinweisversion und Auswahl für externe Medien | 180 Tage |
<!-- /cookie-notice -->

| `__Host-bx_session` | Cookie; Konten melden sich an; erhält den berechtigten Zugriff | Bis zum Ende der Browsersitzung; serverseitige Inaktivitätsgrenze 12 Stunden |
| `bx_session` | Cookie; Entwicklungsalias von __Host-bx_session für Konten bei Anmeldung über HTTP; erhält den berechtigten Zugriff | Bis zum Ende der Browsersitzung; serverseitige Inaktivitätsgrenze 12 Stunden |
| `__Host-bx_remember` | Cookie; Konten wählen bei der Anmeldung „Angemeldet bleiben“; stellt den berechtigten Zugriff wieder her | Vom Betreiber festgelegt, standardmäßig 14 Tage; bei Nutzung erneuert |
| `__Host-bx_customer` | Cookie; Kunden melden sich im Kundenbereich an, sofern die Website einen anbietet; erhält den berechtigten Zugriff | Bis zum Ende der Browsersitzung; serverseitige Inaktivitätsgrenze 12 Stunden |
| `bx_customer` | Cookie; Entwicklungsalias des Cookies des Kundenbereichs für Kunden bei Anmeldung über HTTP; erhält den berechtigten Zugriff | Bis zum Ende der Browsersitzung; serverseitige Inaktivitätsgrenze 12 Stunden |
| `__Host-bx_customer_remember` | Cookie; Kunden wählen bei der Anmeldung im Kundenbereich „Angemeldet bleiben“; stellt den berechtigten Zugriff wieder her | Vom Betreiber festgelegt, standardmäßig 14 Tage; bei Nutzung erneuert |
| `bx_admin_lang` | Lokaler Speicher; Admin-Besuchende wählen eine Sprache oder folgen einem Website-Link mit Sprache; merkt sich die Admin-Sprache | Bis zur Entfernung oder zum Löschen des Browserspeichers |
| `bx_admin_sidebar:*` | Lokaler Speicher; Admin-Besuchende klappen die Seitenleiste ein; merkt sich das Navigationslayout | Bis zur Entfernung oder zum Löschen des Browserspeichers |
| `bx_admin_hints:*` | Lokaler Speicher; angemeldete Mitarbeitende öffnen oder schließen Hinweise; merkt sich geöffnete Hinweise je Konto | Bis zur Entfernung oder zum Löschen des Browserspeichers |
| `bx_media_view:*` | Lokaler Speicher; angemeldete Mitarbeitende wählen Medienraster oder Liste; merkt sich die Ansicht je Konto | Bis zur Entfernung oder zum Löschen des Browserspeichers |
| `bx_media_page_size:*` | Lokaler Speicher; angemeldete Mitarbeitende wählen die Medienseitengröße; merkt sich Einträge je Seite und Konto (bisheriger Media-Schlüssel) | Bis zur Entfernung oder zum Löschen des Browserspeichers |
| `bx_admin_list_page_size:*` | Lokaler Speicher; wenn angemeldete Mitarbeitende Listeneinstellungen ändern; speichert je Liste und Konto die Seitengröße und, sofern angeboten, die Zeilendichte und ausgeblendete Spalten | Bis zur Entfernung oder zum Löschen des Browserspeichers |
| `bx_listing_view` | Lokaler Speicher; Besuchende wählen Raster oder Liste für Blog oder News; merkt sich die Listenansicht | Bis zur Entfernung oder zum Löschen des Browserspeichers |

[ZU ERGÄNZEN: Anwendbare Speicherausnahme dokumentieren oder vor einwilligungspflichtigen Zugriffen eine Einwilligung einholen; zusätzliche Cookies und Speicherzugriffe von Projekterweiterungen aufnehmen.] Im Browser können Sie Speicher löschen oder einschränken. Das Blockieren erforderlicher Cookies kann die Anmeldung verhindern; bei blockierter Präferenzspeicherung wird Ihre Auswahl möglicherweise nicht gemerkt. Erforderliche personenbezogene Verarbeitung stützt sich auf Art. 6 Abs. 1 lit. f, bei Erforderlichkeit für Ihren Vertrag auf lit. b; einwilligungsbasierte Verarbeitung auf lit. a DSGVO.

## Schriftarten und zusätzliche Dienste

Die Standardanwendung liefert ihre Schriftarten von dieser Website aus und enthält weder Werbetracker noch einen Dienst zur Reichweitenmessung. Dienste der Hostingumgebung und Projekterweiterungen sind bei Nutzung gesondert zu beschreiben. [SOWEIT EINSCHLÄGIG ZU ERGÄNZEN: Tatsächliche Analysedienste, eingebundene Dienste sowie deren Einwilligungs- und Empfängerinformationen.]

## Kontaktanfragen und Kommunikation

Bei Nutzung des Kontaktformulars oder anderer angebotener Kontaktwege verarbeiten wir Ihre Angaben, darunter Name, Kontaktadresse, Betreff, Nachricht, Sprache und gegebenenfalls weitere Formularfelder, um die Anfrage zu bearbeiten und zu beantworten. Als erforderlich gekennzeichnete Angaben sind für den jeweiligen Kontaktweg notwendig; ohne sie kann das Formular nicht abgesendet werden. Weitere Angaben sind freiwillig. Übermitteln Sie sensible Informationen bitte erst nach Vereinbarung eines geeigneten Kontaktwegs.

Betrifft die Anfrage einen Vertrag mit Ihnen oder von Ihnen gewünschte vorvertragliche Schritte, ist Art. 6 Abs. 1 lit. b die Grundlage. Bei sonstigen Anfragen gilt lit. f für unser Interesse an der Beantwortung von Nachrichten. Einschlägige gesetzliche Aufbewahrungspflichten beruhen auf lit. c. Nachrichten können in der Anwendung gespeichert und über unseren E-Mail-Dienst an das zuständige Team übermittelt werden. Eine optionale Eingangsbestätigung kann bei entsprechender Aktivierung versendet werden. Das Löschen eines Anwendungsdatensatzes löscht nicht zugleich Kopien in Postfächern oder Sicherungen.

## Schutz vor Spam und Missbrauch

Zur Begrenzung automatisierter Eingaben, doppelter Nachrichten und unberechtigter Anmeldungen verarbeiten wir Verbindungsdaten, Anfragezeitpunkte, Formulartoken, Zähler und schlüsselabhängige Hashwerte aus Client- und Nachrichtendaten. Solche Hashwerte sind nicht automatisch anonym. Sicherheitsprüfungen können Anfragen begrenzen, zurückweisen oder zur Prüfung zurückhalten. Kann eine berechtigte Nachricht nicht gesendet werden, nutzen Sie einen anderen oben genannten Kontaktweg. Grundlage ist Art. 6 Abs. 1 lit. f zum Schutz von Verfügbarkeit, Konten und Empfängern vor Missbrauch.

## Eingeladene Konten, Anmeldung und Passwortprüfung

Für eingeladene Nutzer verarbeiten wir Kontokennungen, Namen, dienstliche Kontaktdaten, Berechtigungen, Kontostatus, Sitzungsdaten und Sicherheitsereignisse. Die Erstdaten können von einem berechtigten Administrator oder der einladenden Organisation statt von Ihnen selbst stammen. Einladungen und Passwortzurücksetzungen werden an die Konto-Adresse versendet. Passwörter und Linktoken werden als Hashwerte gespeichert; die Sitzung ordnet berechtigte Zugriffe einem Nutzer zu.

Die Grundlage der Kontoverarbeitung hängt vom tatsächlichen Verhältnis ab: Art. 6 Abs. 1 lit. b, soweit für einen Vertrag mit der Person erforderlich, gegebenenfalls anwendbares Beschäftigtendatenschutzrecht sowie lit. f für Absicherung und Verwaltung berechtigter Zugriffe. [ZU ERGÄNZEN: Tatsächliches Verhältnis, genaue Grundlage der Kontoverarbeitung, Herkunftsorganisation und Aufbewahrung; Einladungsadressaten die Informationen nach Art. 14 bereitstellen.]

Beim Festlegen oder Ändern eines Passworts fragt die Standardprüfung Pwned Passwords von Superlative Enterprises Pty Ltd, Australien, ab. Unser Server übermittelt nur die ersten fünf Zeichen eines Passwort-Hashwerts, nicht das Passwort, den vollständigen Hashwert oder die Konto-E-Mail-Adresse. Der Anbieter erhält die Serveranfrage und deren Verbindungsmetadaten; Ihr Browser baut dafür keine direkte Verbindung auf. Zweck ist der Schutz vor bekannten kompromittierten Passwörtern auf Grundlage von Art. 6 Abs. 1 lit. f. [ZU ERGÄNZEN: Tatsächliche Dienstkonfiguration, Verarbeitungsorte des Anbieters und gegebenenfalls erforderliche Drittlandgarantien.] Anbieterinformationen: [Datenschutzinformationen von Pwned Passwords](https://haveibeenpwned.com/Privacy).

## Empfänger und internationale Verarbeitung

Empfänger können berechtigte Mitarbeiter, Hosting- und E-Mail-Anbieter sowie der oben beschriebene Passwortprüfdienst sein. Soweit ein Dienstleister als Auftragsverarbeiter tätig wird, ist ein Vertrag nach Art. 28 erforderlich. Gesetzlich verlangte Offenlegungen sind gesondert zu prüfen. Nutzen Sie einen angebotenen externen Messenger, verarbeitet auch dessen Anbieter Daten; alternativ stehen E-Mail oder Kontaktformular zur Verfügung.

[ZU ERGÄNZEN: Tatsächlichen E-Mail-Anbieter und weitere Empfänger, deren Zwecke und Verarbeitungsorte einschließlich gegebenenfalls angebotener Messenger benennen. Für jede Übermittlung personenbezogener Daten außerhalb des EWR den einschlägigen Angemessenheitsbeschluss oder einen anderen zulässigen Mechanismus, etwa anwendbare Garantien nach Art. 46, und den Zugang zu einer Kopie angeben. Hashverfahren oder eine EU-Hostingadresse schließen internationale Verarbeitung nicht automatisch aus.]

## Speicherdauer und Löschung

Die Aufbewahrung richtet sich nach Zweck, laufender Korrespondenz, gesetzlichen Pflichten und der Erforderlichkeit zur Geltendmachung, Ausübung oder Verteidigung von Rechtsansprüchen. Der folgende Plan erfasst auch Postfachkopien und begrenzt aufbewahrte Sicherungen. [ZU ERGÄNZEN: Tatsächliche Fristen vor der Veröffentlichung festlegen, begründen und umsetzen.]

| Daten | Frist oder Löschkriterium |
|---|---|
| Zugriffs-, Fehler- und Sicherheitsprotokolle | [ZU ERGÄNZEN: Tatsächliche Fristen und Löschung.] |
| Gewöhnliche Kontaktanfragen und Korrespondenz | [ZU ERGÄNZEN: Frist nach abschließender Bearbeitung; einschlägige Aufbewahrungspflicht und eingeschränkte weitere Speicherung angeben.] |
| Ausgesonderter Spam | Spam wird 30 Tage nach Eingang in den Papierkorb verschoben. Nach einer Wiederherstellung beginnen die 30 Tage erneut. Nur der Betreiber löscht ihn endgültig, indem er den Papierkorb leert. |
| Fehlgeschlagene E-Mail-Warteschlangeneinträge | Geplante Löschung nach 90 Tagen ab Erstellung; erfasst weder angenommene E-Mails noch Postfachkopien. [ZU ERGÄNZEN: laufenden Scheduler-Worker in dieser Installation bestätigen und tatsächliches Bereinigungsintervall festlegen.] |
| Konten, Einladungen und Zurücksetzungen | [ZU ERGÄNZEN: Kontolebenszyklus und Löschung verbrauchter, abgelaufener oder widerrufener Einträge; ein Linkablauf ist noch keine Löschung.] |
| Sitzungen, Postfächer und Sicherungen | [ZU ERGÄNZEN: Serverseitige Bereinigung, Postfachfristen, Sicherungsrotation und Umgang mit wiederhergestellten gelöschten Daten.] |

## Ihre Rechte

Unter den jeweiligen Voraussetzungen können Sie Auskunft, Berichtigung, Löschung und Einschränkung nach Art. 15 bis 18 DSGVO verlangen. Art. 20 gewährt Datenübertragbarkeit für einschlägige automatisierte Verarbeitung auf Grundlage von Einwilligung oder Vertrag. Einwilligungen können Sie für die Zukunft widerrufen; die Rechtmäßigkeit früherer Verarbeitung bleibt unberührt. Wenden Sie sich über die oben genannten Kontaktwege an den Verantwortlichen. Anträge werden grundsätzlich innerhalb eines Monats beantwortet; eine begründete Verlängerung ist im Rahmen von Art. 12 möglich.

**Widerspruchsrecht:** Nach Art. 21 können Sie aus Gründen Ihrer besonderen Situation einer Verarbeitung auf Grundlage berechtigter Interessen widersprechen. Wir beenden diese Verarbeitung dann, soweit nicht die gesetzlichen Fortsetzungsgründe vorliegen, insbesondere überwiegende zwingende Gründe oder Rechtsansprüche.

## Beschwerden und automatisierte Entscheidungen

Nach Art. 77 können Sie sich bei einer Datenschutzaufsichtsbehörde beschweren, insbesondere in dem Mitgliedstaat Ihres gewöhnlichen Aufenthalts, Ihres Arbeitsplatzes oder des Orts des vermuteten Verstoßes. [ZU ERGÄNZEN: Name und Website der zuständigen Behörde.] Sie müssen sich dazu nicht zuerst an uns wenden.

[VOM BETREIBER ZU BESTÄTIGEN: Die Funktionen dieser Installation treffen keine ausschließlich automatisierten Entscheidungen mit rechtlicher oder ähnlich erheblicher Wirkung nach Art. 22.] Missbrauchsfilter und Passwortprüfungen treffen technische Sicherheitsentscheidungen; projektspezifisches Profiling oder erhebliche automatisierte Entscheidungen erfordern eine eigene Prüfung und ergänzende Informationen. Diese Erklärung ist bei Änderungen der Dienste oder Verarbeitung zu überprüfen.

<!-- section:newsletter -->

## Newsletter

Wir versenden Neuigkeiten per E-Mail nur mit Ihrer Einwilligung (Art. 6 Abs. 1 Buchst. a DSGVO). Wir verarbeiten Ihre E-Mail-Adresse, den optionalen Namen, Sprache und gewählten Themen. Beim Double-Opt-in bestätigen Sie zunächst den Link in unserer Bestätigungsnachricht; erst danach erhalten Sie den Newsletter.

Sie können Ihren Namen im Präferenzzentrum ändern oder entfernen. Nach der Abmeldung bleibt der Name erhalten, solange der Abonnentendatensatz gespeichert wird; bei der Löschung wird er entfernt.

Das Einwilligungsprotokoll erfasst Anfrage, Bestätigung und Widerruf mit Zeitpunkt, Zweck, Sprache, Quelle und der Version des Einwilligungstexts (Hash des genau angezeigten Texts). Themenänderungen werden ebenfalls protokolliert. Es enthält weder IP-Adresse noch User-Agent oder deren Hash.

Wir nutzen die Adresse bis zu Ihrem Widerruf. Unbestätigte Anmeldungen werden 14 Tage nach der letzten Bestätigungsmail in den Papierkorb verschoben; noch nicht angeschriebene Web-Anmeldungen nach 7 Tagen, entsprechende Importe nach 56 Tagen. Der Betreiber löscht sie anschließend endgültig aus dem Papierkorb. Bei einmal bestätigten Abonnements bleibt der Einwilligungsnachweis nach dem Widerruf bis zur Löschung erhalten. [ZU ERGÄNZEN: Aufbewahrungsfrist des Einwilligungsnachweises nach Widerruf festlegen und umsetzen; laufenden Scheduler zur Bereinigung bestätigen.]

Jeder Newsletter enthält einen Abmeldelink mit einem Klick und einen Link zum Präferenzzentrum. Dort können Sie Sprache und Themen ändern oder Ihre Einwilligung widerrufen. Der Widerruf berührt die Rechtmäßigkeit der bisherigen Verarbeitung nicht. Wir messen weder Öffnungen noch Klicks im Newsletter.

Auftragsverarbeiter/Mail-Relay: {{operator.public.details.hostingProvider}}. [ZU ERGÄNZEN: Tatsächlichen Mailanbieter, Auftragsverarbeitungsvertrag, Verarbeitungsorte und Garantien für etwaige Übermittlungen außerhalb des EWR prüfen; abweichenden Anbieter ersetzen.]

<!-- /section:newsletter -->

<!-- section:customers -->

## Kundenkonto

Bei der Registrierung speichern wir Ihre E-Mail-Adresse, Ihren optionalen Namen, Ihre Sprache und den Registrierungszeitpunkt, um Ihr Konto zu betreiben (Art. 6 Abs. 1 Buchst. b DSGVO). Den Passwort-Hash speichern wir erst, wenn Sie Ihre Adresse bestätigen und ein Passwort wählen; Anmeldezeiten werden bei der Anmeldung erfasst. Ein technisch notwendiges Sitzungscookie hält Sie angemeldet.

Eine unbestätigte Registrierung wird nach 14 Tagen in den Papierkorb verschoben. Eine Wiederherstellung beginnt eine neue Bestätigungsfrist von 14 Tagen. Das Verschieben eines Kontos in den Papierkorb löscht seine Daten nicht. Wir bewahren die Kontodaten auf, bis der Betreiber sie aus dem Papierkorb endgültig löscht; Sie können uns kontaktieren und die Löschung verlangen. Keine zeitgesteuerte Regel löscht ein Konto.

### Gespeicherte Adressen

Wir speichern Ihre Postanschriften und freiwillig angegebenen Telefonnummern, damit Sie Ihr Adressbuch verwalten können.

Sie können diese Daten herunterladen und einzelne Adressen entfernen. Wenn Sie Ihr Konto schließen, löschen wir Ihren Kundendatensatz und Ihre gespeicherten Adressen.

<!-- /section:customers -->

<!-- section:comments -->

## Kommentare zu Blogbeiträgen

Wenn Sie kommentieren, verarbeiten wir Ihren Namen, als Gast Ihre E-Mail-Adresse, Ihren Text und den Zeitpunkt. Bei Kunden ordnen wir den Kommentar dem Konto zu und kopieren die E-Mail-Adresse nicht in den Kommentar. Wir prüfen Kommentare, um den Austausch zu ermöglichen und Missbrauch zu verhindern, auf Grundlage unseres berechtigten Interesses nach Art. 6 Abs. 1 lit. f DSGVO. Nach Freigabe werden Name, Text und Zeitpunkt veröffentlicht; die E-Mail-Adresse eines Gastes und Kontokennungen sind niemals öffentlich. Beim Kommentar speichern wir weder IP-Adresse noch IP-Hash.

Kommentare einschließlich der E-Mail-Adresse eines Gastes bleiben gespeichert, bis der Betreiber den Kommentar löscht. Das Schließen der Kommentarfunktion oder das Verschieben in Spam oder Papierkorb löscht keine Daten. Sie können der Verarbeitung widersprechen, Auskunft, Berichtigung oder Löschung verlangen oder einen Kommentar über die Kontaktdaten dieser Datenschutzerklärung melden.

<!-- /section:comments -->
