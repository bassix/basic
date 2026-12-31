# Newsletter

Wer sich über das Formular auf der Kontaktseite Ihrer Website zum Newsletter anmeldet, bestätigt zuerst die eigene E-Mail-Adresse. Nur bestätigte Abonnenten erhalten Ihre Kampagnen per E-Mail. Unter **Newsletter** in der Seitenleiste finden Sie **Abonnenten**, **Listen**, **Segmente**, **Kampagnen** und **Einstellungen**.

Die Redaktion kann Kampagnen schreiben, in der Vorschau prüfen und testweise verschicken. Alles andere ist der Administration vorbehalten, wie die Überschriften zeigen.

Nach der Wiederherstellung bleibt der Kampagnenversand gesperrt, bis der Betreiber die Abmeldeliste bereitstellt oder den Versand ausdrücklich freigibt.

## Aufgaben

### Abonnenten finden (Administration)

1. Öffnen Sie **Newsletter › Abonnenten**.
2. Geben Sie unter **Nach Adresse suchen** eine Adresse ein oder filtern Sie nach **Status**, **Sprache**, **Liste**, **Angemeldet ab** und **Angemeldet bis**.
3. Öffnen Sie eine Zeile. Dort sehen Sie die **Details**, die **Listen** der Person und den **Einwilligungsverlauf**.

Die Kacheln über der Liste zeigen die Abonnentenzahlen und die **Anmeldungen in dieser Stunde**. Gehen in einer Stunde zu viele Anmeldungen ein, sind bis zum Ende der Stunde keine weiteren möglich. Im Hinweis steht, bis wann die Sperre gilt.

### Abonnenten von Hand hinzufügen (Administration)

Vorher nötig: Das Absenderkonto zeigt **Verbindung geprüft** ([Schritt 4 im Schnellstart](quick-start.md#schritt-4-e-mail-versand-einrichten)). Darüber geht die Bestätigungs-E-Mail hinaus.

1. Wählen Sie unter **Newsletter › Abonnenten** die Aktion **Abonnenten hinzufügen**.
2. Geben Sie die **E-Mail-Adresse** ein und wählen Sie die **Sprache** für die Bestätigungsmail und den Newsletter.
3. Markieren Sie die gewünschten **Listen**.
4. Wählen Sie **Abonnenten hinzufügen**.

Die Person erhält eine E-Mail zur Bestätigung. Erst wenn sie bestätigt hat, bekommt sie den Newsletter. Bereits angemeldete oder auf Wunsch gelöschte Adressen werden abgewiesen. Das gilt auch für Adressen, an die sich wiederholt keine Nachrichten zustellen ließen.

### Abonnenten aus einer Datei übernehmen (Administration)

1. Wählen Sie unter **Newsletter › Abonnenten** die Aktion **Importieren**.
2. Wählen Sie eine CSV-Datei oder ziehen Sie sie auf das Feld. Die Spalte `email` ist Pflicht. Möglich sind außerdem `name`, `locale`, `list`, `consented_at`, `source` und `evidence`.
3. Wählen Sie unter **Importieren als** die Option **Ausstehend: Bestätigungs-E-Mail senden**. Nur wenn Sie die Einwilligung belegen können, wählen Sie **Bestätigt: Ich habe einen Einwilligungsnachweis** und beschreiben den Nachweis im eingeblendeten Feld.
4. Wählen Sie **Importieren**.

Die Zusammenfassung zeigt **Gelesene Zeilen**, **Angelegte Abonnenten**, **Vorgemerkte Bestätigungs-E-Mails** und **Übersprungene Zeilen**. Zu jeder übersprungenen Zeile erfahren Sie den Grund. Die Datei darf höchstens 50.000 Zeilen enthalten und bis zu 5 MB groß sein.

Wenn beim Hinzufügen oder Importieren von Abonnenten eine Wartezeit erscheint, warten Sie vor dem nächsten Versuch. Wenn Sie das Formular mit einer ungültigen E-Mail-Adresse oder ohne den erforderlichen Einwilligungsnachweis absenden, ersetzt der Hinweis am Feld die Wartezeit.

### Abonnentendaten exportieren (Administration)

1. Filtern Sie die Liste unter **Newsletter › Abonnenten** nach Bedarf. Auf dem Smartphone öffnen Sie dazu zuerst **Filter**.
2. Wählen Sie **CSV exportieren**.

Für eine Kopie der Daten einer einzelnen Person öffnen Sie deren Eintrag und wählen **Personenbezogene Daten herunterladen**. Wo die Person sonst noch stehen kann, sagt [Personenbezogene Daten: Auskunft und Löschung](personal-data.md).

### Listenzugehörigkeit ändern (Administration)

Öffnen Sie für eine einzelne Person den Eintrag, setzen oder entfernen Sie die Häkchen bei den Listen und wählen Sie **Listen speichern**.

So ändern Sie die Zuordnung mehrerer Personen zugleich:

1. Markieren Sie die Zeilen oder wählen Sie **Alle auf dieser Seite auswählen**. Gibt es weitere Treffer für den Filter, können Sie auch sämtliche Treffer auswählen.
2. Wählen Sie **Zu Liste hinzufügen …** oder **Aus Liste entfernen …** und anschließend die Liste.
3. Bestätigen Sie beim Hinzufügen per Häkchen, dass die Personen eingewilligt haben. Wählen Sie dann **Zu Liste hinzufügen** oder **Aus Liste entfernen**.

### Listen und Segmente anlegen (Administration)

Mit Listen gruppieren Sie Abonnenten beispielsweise nach Themen. Öffentliche Listen erscheinen im Anmeldeformular und in den persönlichen Newsletter-Einstellungen der Abonnenten. Private Listen befüllen Sie selbst.

1. Öffnen Sie **Newsletter › Listen** und wählen Sie **Neue Liste**.
2. Geben Sie unter **Schlüssel** eine Kennung für den Import und Export ein. Verwenden Sie Kleinbuchstaben, Ziffern und Bindestriche. Tragen Sie unter **Name je Sprache** mindestens einen Namen ein.
3. Für eine öffentliche Liste markieren Sie **Diese Liste im Anmeldeformular und in den Newsletter-Einstellungen der Abonnenten anbieten**.
4. Wählen Sie **Liste speichern**.

Ein Segment ist ein gespeicherter Filter für bestätigte Abonnenten. Sie können nach Liste, Sprache, Herkunft und Anmeldezeitraum filtern. Öffnen Sie **Newsletter › Segmente**, wählen Sie **Neues Segment**, legen Sie den Filter fest und wählen Sie **Segment speichern**.

### Kampagne schreiben

1. Öffnen Sie **Newsletter › Kampagnen** und wählen Sie **Neue Kampagne**.
2. Füllen Sie **Kampagnenname** aus. Diesen Namen sieht nur Ihr Team.
3. Wählen Sie unter **Sprachen** eine Sprache. Geben Sie **Betreff**, bei Bedarf **Vorschautext im Posteingang** und **Nachricht** ein. Die Standardsprache braucht immer einen Text. Fehlt eine Übersetzung, erscheint dieser Text.
4. Wählen Sie **Speichern**. Mit **Vorschau** prüfen Sie die E-Mail auf dem Smartphone oder am Rechner, in heller oder dunkler Ansicht und mit oder ohne Namen.

Unter **Nachricht** finden Sie Hinweise zur Formatierung. Mit `{{name}}` setzen Sie den gespeicherten Namen ein. Bei `{{name|Liebe Leserin, lieber Leser}}` erscheint bei fehlendem Namen die Anrede hinter dem Strich. Über **Bild einfügen** können Sie ausschließlich Bilder aus der Mediathek verwenden. Geben Sie sie dort zuerst frei (siehe [Medien](media.md)).

### Testnachricht senden

1. Speichern Sie die Kampagne.
2. Wählen Sie **Test senden**, markieren Sie bis zu fünf interne Adressen und wählen Sie erneut **Test senden**.

Tests gehen ausschließlich an interne Empfänger aus den Angaben zum Website-Inhaber, nie an Abonnenten. Fehlen Adressen, meldet der Dialog das. Die Administration erhält dort **Website-Inhaber öffnen**. Mit dem Profil Redaktion bitten Sie die Administration, eine Adresse einzutragen. Vor dem Versand müssen Sie den gespeicherten Text der Kampagne testen.

### Kampagne senden oder planen (Administration)

Vorher nötig: Mindestens ein Abonnent hat den Status **Bestätigt**. Das Absenderkonto zeigt **Verbindung geprüft** ([Schritt 4 im Schnellstart](quick-start.md#schritt-4-e-mail-versand-einrichten)). Unter **Interne Empfänger** steht eine Adresse für die Testnachricht ([Schritt 3](quick-start.md#schritt-3-name-und-inhaber-der-website-eintragen)).

1. Markieren Sie in der Kampagne unter **Empfänger** die gewünschten Listen. Ohne Auswahl erreichen Sie alle bestätigten Abonnenten. Bei Bedarf wählen Sie **Mit Segment eingrenzen**. Speichern Sie.
2. Wählen Sie **Senden oder planen**.
3. Wählen Sie unter **Wann** entweder **Jetzt** oder **Später** und legen Sie für den späteren Versand Datum und Uhrzeit in der Zeitzone der Website fest.
4. Prüfen Sie Empfängerzahl und geschätzte Dauer. Bestätigen Sie mit **An … Abonnenten senden**.

Mit der Planung steht der Text für den Versand fest. Wer sich vor dem Versand der eigenen E-Mail abmeldet, erhält sie nicht mehr.

### Versand unterbrechen, fortsetzen oder abbrechen (Administration)

Wählen Sie während des Versands **Pausieren**. Mit **Fortsetzen** geht es an derselben Stelle weiter. Niemand erhält die Nachricht doppelt. **Kampagne abbrechen** stoppt alle noch wartenden Nachrichten. Bereits versandte E-Mails können Sie nicht zurückrufen.

### Fehlgeschlagene E-Mails prüfen (Administration)

Öffnen Sie in einer laufenden oder gesendeten Kampagne **Empfänger anzeigen** oder **Fehlgeschlagene anzeigen**. Dort können Sie **Fehlgeschlagene Mails dieser Kampagne erneut senden** wählen.

## Zustände und ihre Bedeutung

Bei Abonnenten sehen Sie folgende Angaben:

- **Ausstehend** bedeutet, dass die Bestätigung der Anmeldung fehlt. Die Person erhält keine Kampagnen.
- **Bestätigt** bedeutet, dass die Person Kampagnen erhält.
- Bei **Abgemeldet** hat die Person das Abonnement beendet. Nur sie selbst kann sich auf der Website erneut anmelden.
- Bei **Unzustellbar** ist die Zustellung dauerhaft gescheitert.
- **Gesperrt** kennzeichnet eine von Ihnen gesperrte Adresse. Sie erhält auch nach erneuter Anmeldung keinen Newsletter mehr.
- Im **Papierkorb** ruht der Newsletter-Versand für diese Person. Der Bestätigungslink ist ungültig.

Bei Kampagnen sehen Sie den Stand des Versands:

- Einen **Entwurf** können Sie bearbeiten. Auch eine geplante Kampagne wird beim Speichern wieder zum Entwurf.
- **Geplant** bedeutet, dass die Kampagne auf ihren Termin wartet.
- Bei **Wird gesendet** läuft der Versand.
- Bei **Pausiert** nennt ein Hinweis den Grund der Unterbrechung, etwa eine Versandpause unter **E-Mail › Einstellungen** oder zu viele unzustellbare Nachrichten.
- **Gesendet** und **Abgebrochen** kennzeichnen abgeschlossene Kampagnen. Sie können diese mit **Duplizieren** kopieren, aber nicht mehr ändern.
- Bei **Teilweise gesendet** ist der Versand einzelner E-Mails fehlgeschlagen.

„Gesendet“ bestätigt nur die Annahme durch den Mailserver. Ob die Nachricht den Posteingang erreicht hat, ist damit offen.

## Fehler und ihre Behebung

- Abonnenten versehentlich in den Papierkorb gelegt? Markieren Sie die Person in der Ansicht **Papierkorb** und wählen Sie **Wiederherstellen**. Der frühere Status gilt wieder.
- Für eine dauerhafte Löschung legen Sie den Eintrag zuerst in den Papierkorb und wählen dort **Endgültig löschen**. Nur ein unkenntlich gemachter Prüfwert der Adresse bleibt gespeichert, damit sie beim Import nicht versehentlich wieder hinzukommt. Die Löschung ist unwiderruflich. Die anderen Stellen nennt [Personenbezogene Daten: Auskunft und Löschung](personal-data.md).
- Speichern Sie Änderungen an einer geplanten Kampagne, entfällt der Termin. Senden Sie einen neuen Test und planen Sie erneut.
- Falsche Listen ausgewählt? Pausieren Sie die Kampagne sofort oder brechen Sie sie ab. Verschickte Nachrichten lassen sich nicht zurückrufen.
- Löschen Sie eine Liste, bleiben die Abonnements bestehen. Die Zuordnungen gehen unwiderruflich verloren. Solange ein Entwurf, eine geplante oder eine laufende Kampagne die Liste nutzt, können Sie sie nicht löschen.

## Verwandte Einstellungen

Die Einstellungen sieht nur die Administration. Unter **Newsletter › Einstellungen** sehen Sie, ob der Versand bereit und das Anmeldeformular auf der Website sichtbar ist. Das Formular bleibt verborgen, wenn das Modul aus ist, kein Absenderkonto bereitsteht, der Versand pausiert, eine Sicherheitssperre wegen unzustellbarer Nachrichten greift oder eine öffentliche Liste fehlt.

Der Versand hängt von einem geprüften Absenderkonto und dem Zustellstatus unter [E-Mail](email.md) ab. Die internen Testadressen stehen beim Website-Inhaber in den [Einstellungen](website.md). Beides kann nur die Administration ändern. Sie schaltet außerdem den Newsletter unter **Module** ein und aus. Beim Ausschalten bleiben alle Daten erhalten.

Zurück zum [Inhaltsverzeichnis](README.md).
