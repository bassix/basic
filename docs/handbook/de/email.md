# E-Mail

Unter **E-Mail** unten in der Seitenleiste finden Sie **Postausgang**, **Zustellung** und **Einstellungen**. Hier richten Sie das Postfach für den Versand ein und sehen alle E-Mails Ihrer Website, von Antworten auf Kontaktanfragen und Newslettern bis zu Einladungen, Passwortlinks und Benachrichtigungen. Sie können den Versand prüfen und bei Bedarf wiederholen.

Die Aufgaben dieses Kapitels erledigt die Administration, mit einer Ausnahme: [Versand einer E-Mail prüfen](#versand-einer-e-mail-prüfen). Alle mit Zugang zum Verwaltungsbereich können den **Postausgang** öffnen. Redaktion und Kontaktservice sehen nur den Status der E-Mails aus ihrem Aufgabenbereich. Empfänger, Inhalt und Aktionen sowie die Bereiche **Zustellung** und **Einstellungen** sind der Administration vorbehalten. Bei Versandfehlern steht neben **Postausgang** etwa „2 fehlgeschlagen“.

## Aufgaben

### Versand einer E-Mail prüfen

1. Öffnen Sie **E-Mail › Postausgang**.
2. Wählen Sie **Alle**, **Probleme**, **Wartend** oder **Gesendet**. Der Reiter **Kopie nicht abgelegt** erscheint nur bei Problemen mit Kopien.
3. Nutzen Sie **Empfänger oder Betreff suchen**. Mit dem Profil Redaktion oder Kontaktservice heißt das Feld **Betreff suchen** und findet keine Empfänger. Unter **Filter** können Sie die Liste zusätzlich mit **Art**, **Gesendet ab** und **Gesendet bis** eingrenzen.
4. Öffnen Sie eine Nachricht. Oben sehen Sie den Status. Die Administration sieht unter **Zustellung** außerdem die einzelnen Schritte in zeitlicher Reihenfolge. Mit dem Profil Redaktion oder Kontaktservice steht dort stattdessen „Ihre Berechtigungen zeigen nur den Status einer E-Mail.“

Bei Problemen nennt ein Hinweis oben der Administration die Ursache und den nächsten Schritt, etwa „Prüfen Sie die Adresse des Empfängers.“

### E-Mail erneut versenden

1. Öffnen Sie die Nachricht im **Postausgang**.
2. Wählen Sie **Erneut senden** und bestätigen Sie.
3. Verfolgen Sie den Versand über **Neue E-Mail öffnen**.

Die Website erstellt die Nachricht aus den zugrunde liegenden Daten neu. Der Inhalt kann daher abweichen. Die erste Nachricht bleibt in der Liste. Ist der Versandstatus unklar, fragen Sie zuerst beim Empfänger nach, damit er die Nachricht nicht doppelt erhält. Ist die Quelle endgültig gelöscht, etwa ein Kommentar, lässt sich die Nachricht nicht erneut senden.

### Gesendete E-Mail ansehen

Öffnen Sie die Nachricht. Unter **Inhalt** finden Sie die **HTML-Vorschau** und die **Klartext-Vorschau**. Mit **.eml herunterladen** speichern Sie die Nachricht als Datei. E-Mails mit persönlichen Links wie Einladungen oder Nachrichten zum Zurücksetzen des Passworts werden nie gespeichert. Daher lässt sich ihr Inhalt nicht anzeigen. Dasselbe gilt für die Benachrichtigung über einen Kommentar oder eine zugewiesene Kontaktanfrage, sobald der Kommentar, das Konto seines Verfassers oder die Anfrage endgültig gelöscht ist: Der Eintrag bleibt mit Empfänger, Zeitpunkt und Status erhalten, Betreff und Text fehlen.

Die Administration findet unter **Technische Details** die **Nachrichten-ID** und übernimmt sie mit **Kopieren** in die Zwischenablage. Die ID bezeichnet auf jedem Mailserver genau diese eine E-Mail. Nennen Sie die ID Ihrem E-Mail-Anbieter oder dem des Empfängers, dann lässt sich die E-Mail dort im Protokoll finden. Die Nachrichten-ID ist eine lange Folge aus Buchstaben und Ziffern mit der Domain Ihrer Absenderadresse dahinter, zum Beispiel `<01a2…@ihre-domain.de>`. Bei E-Mails aus der Zeit vor Version 3.12 steht am Ende `@basic.invalid`.

### Absenderkonto einrichten

1. Öffnen Sie **E-Mail › Einstellungen**. Der Abschnitt **Absenderkonto** steht ganz oben.
2. Füllen Sie unter **Kontokennung** die Felder **Kontobezeichnung** und **Absendername** aus. Den Absendernamen sehen die Empfänger.
3. Tragen Sie unter **Ausgehende Mail (SMTP)** die Angaben Ihres Anbieters ein. Dazu gehören **Server-Host**, **Port**, **Verbindungssicherheit** (TLS, STARTTLS oder NONE), **Benutzername** und **Neues Passwort**.
4. Wählen Sie am Ende jedes geänderten Abschnitts **Speichern**.
5. Wählen Sie unter **SMTP-Prüfung** die Aktion **SMTP prüfen und aktivieren**. Bei Erfolg erscheint „Die SMTP-Prüfung war erfolgreich. Dieses Konto ist jetzt ausgewählt.“
6. Wählen Sie im Abschnitt **Testnachricht senden** unter **Empfänger-E-Mail** eine Adresse und dann **Testnachricht senden**.

Zur Auswahl stehen die internen Empfänger aus den Angaben zum Website-Inhaber (siehe [Einstellungen](website.md)). Ist die Liste leer, tragen Sie dort zuerst eine Adresse ein. Lassen Sie bei späteren Änderungen **Neues Passwort** leer, um das gespeicherte Passwort zu behalten.

### Kopie im Gesendet-Ordner ablegen

1. Öffnen Sie **E-Mail › Einstellungen** und gehen Sie zum Abschnitt **Eingehende Mail**. Füllen Sie **Eingehende Mail (IMAP)** wie beim Versand aus. Wählen Sie bei **Verbindungssicherheit** TLS und als **Port** 993; STARTTLS wird beim Lesen von E-Mails nicht unterstützt, darauf weist auch der Text unter **Verbindungssicherheit** hin. Wählen Sie dann **Speichern**.
2. Wählen Sie unter **IMAP und Ordner prüfen** die Aktion **IMAP prüfen**. Danach erscheinen die Ordner des Postfachs. Ob Kopien wirklich abgelegt werden, ist damit noch nicht bewiesen: Der Hintergrunddienst muss mit demselben PHP laufen. Wird eine Kopie nicht abgelegt, nennt der **Postausgang** den Grund.
3. Stellen Sie **Gesendet-Kopie** auf **Über IMAP ablegen** und wählen Sie unter **IMAP-Gesendet-Ordner** den gewünschten Ordner.
4. Wählen Sie **Speichern**.

Legt Ihr Anbieter selbst Kopien ab, wählen Sie **Kopie beim Anbieter erwartet**. Bei **Keine automatische Kopie** wird nichts abgelegt.

### Versand unterbrechen

1. Öffnen Sie **E-Mail › Einstellungen**. Markieren Sie unter **Versand- und Antwortrichtlinie** die Option **Versand pausieren** und wählen Sie **Speichern**.
2. Zum Fortsetzen entfernen Sie das Häkchen und speichern erneut.

Während der Pause bleiben wartende Nachrichten in der Warteschlange.

### Zahl der E-Mails pro Stunde begrenzen

1. Öffnen Sie **E-Mail › Einstellungen** und gehen Sie zum Abschnitt **Versandgrenze**.
2. Tragen Sie bei **Gesendete Mails pro Stunde** eine ganze Zahl ein und wählen Sie **Speichern**.

Jede E-Mail der Website zählt mit, auch der Newsletter. Ist die Zahl erreicht, warten weitere Nachrichten im **Postausgang** und gehen später heraus. Auch Ihr Mailanbieter setzt eine Grenze. Wählen Sie deshalb eine kleinere Zahl.

### Absenderdomain und gesperrte Adressen prüfen

1. Öffnen Sie **E-Mail › Zustellung**.
2. Prüfen Sie unter **Absenderdomain** die Angaben zu SPF, DKIM, DMARC und MX. Dort steht jeweils **Gefunden**, **Fehlt**, **Prüfen** oder **Nicht geprüft**. Nach Änderungen durch Ihren Anbieter wählen Sie **Erneut prüfen**.
3. Soll eine Adresse wieder E-Mails erhalten, markieren Sie sie unter **Gesperrte Adressen** und wählen **Sperre aufheben**.

Eine Adresse wird gesperrt, wenn innerhalb von 7 Tagen zwei verschiedene E-Mails an sie zurückkommen. Die nächste E-Mail an sie schlägt fehl, weil die Adresse auf der Sperrliste steht. Die Liste zeigt eine Adresse nur, solange jemand auf der Website sie verwendet (Konto, wartende Registrierung, Kunde, Abonnent) oder der **Postausgang** noch eine E-Mail an sie enthält. Sonst steht dort **Gelöschte Adresse** und die Sperre gilt weiter. Das geschieht sofort, wenn die Person ihre Adresse ändert oder endgültig gelöscht wird. Aufräumen müssen Sie nichts: Nach **Sperre aufheben** können wieder E-Mails an die Adresse gehen.

Kommen viele Newsletter als unzustellbar zurück, stoppt der Newsletter-Versand. Im Hinweis können Sie **Newsletter-Versand fortsetzen** wählen. Bei einer alten Liste genügt dafür manchmal ein einziger Newsletter. Bereinigen Sie die Liste, bevor Sie fortsetzen, siehe [Newsletter](newsletter.md). Kontakt- und Systemnachrichten gehen weiterhin heraus.

### Wenn der Mailserver nicht antwortet

Ihre Website wartet einige Sekunden auf das Postfach unter **Eingehende Mail (IMAP)** und arbeitet dann weiter. E-Mails gehen trotzdem hinaus, denn dafür ist der Server unter **Ausgehende Mail (SMTP)** zuständig. Die nächsten Versuche laufen ohne Ihr Zutun:

- Antworten und zurückgekommene E-Mails holt Ihre Website etwa innerhalb einer Minute ab, sobald der Server antwortet.
- Eine Kopie für den Gesendet-Ordner wartet. Auf der Seite der E-Mail steht unter **Zustellung** dann **Kopie wartet** mit dem Grund. Der nächste Versuch folgt nach einer Minute, weitere nach immer längeren Pausen von höchstens sechs Stunden. Nach drei Tagen zeigt die E-Mail **Kopie nicht abgelegt**.

1. Wählen Sie **IMAP prüfen**. Heißt es dort, dass der Mailserver nicht antwortet, kontrollieren Sie **Server-Host**, **Port** und **Verbindungssicherheit**.
2. Stimmen die Angaben, fragen Sie Ihren E-Mail-Anbieter nach einer Störung.
3. Sobald der Server antwortet, öffnen Sie jede E-Mail mit **Kopie nicht abgelegt** und wählen **Kopie erneut ablegen**.

Die Meldung kann auch lauten, dass die Website auf diesem Server kein Postfach öffnen kann, weil dort eine Funktion von PHP fehlt. An Ihren Zugangsdaten liegt es dann nicht und E-Mails gehen weiterhin hinaus. Unter **Details** steht, was fehlt. Bitten Sie Ihren Hosting-Anbieter darum und wählen Sie danach noch einmal **IMAP prüfen**.

## Zustände und ihre Bedeutung

| Anzeige | Bedeutung |
|---|---|
| Wartet | Die E-Mail liegt in der Warteschlange. |
| Wird gesendet | Die Nachricht wird gerade an den Mailserver übergeben. |
| Gesendet | Der Mailserver hat die E-Mail angenommen. Ob sie im Posteingang angekommen ist, bleibt offen. |
| Nicht gesendet | Der Versand ist fehlgeschlagen. Den Grund sehen Sie auf der Seite. Im Produktivbetrieb verhindert ein fehlender Empfänger oder eine reservierte Domain nur den Versand dieser Benachrichtigung. Korrigieren Sie den Empfänger in den Angaben zum Website-Inhaber. |
| Nicht bestätigt | Ob der Versand geklappt hat, ist unklar. |
| Unzustellbar | Der Server des Empfängers hat die Nachricht später zurückgeschickt. Auf der Seite steht „Diese E-Mail kam als unzustellbar zurück“. |
| Abgelehnt | Der empfangende Server hat die Nachricht aufgrund seiner Regeln abgewiesen. |
| Verzögert | Die Zustellung steht noch aus. Ein weiterer Versuch folgt automatisch. |
| Pausiert | Der Versand ist unterbrochen oder die Versandgrenze erreicht. |
| Abgebrochen | Der Vorgang wurde vor dem Versand gestoppt und die E-Mail geht nicht mehr heraus, etwa die wartende Benachrichtigung über einen endgültig gelöschten Kommentar. |
| Testmodus | Diese Installation stellt Empfängern keine Nachrichten zu. |
| Kopie nicht abgelegt | Die Nachricht ging heraus. Die Kopie im Gesendet-Ordner fehlt. |

In den Einstellungen sehen Sie für jede Verbindung **Verbindung geprüft** oder **Nicht geprüft** sowie **Passwort gespeichert** oder **Kein Passwort gespeichert**.

## Fehler und ihre Behebung

- Nach Änderungen an Server, Port, Benutzername oder Passwort müssen Sie das Konto erneut prüfen. Wählen Sie **SMTP prüfen und aktivieren**.
- Bleiben Prüfung und Testversand ausgegraut, speichern Sie zuerst Ihre Änderungen.
- Bei **Kopie nicht abgelegt** prüfen Sie IMAP und den Ordner. Öffnen Sie dann die Nachricht und wählen Sie **Kopie erneut ablegen**. Dabei geht keine weitere E-Mail heraus.
- Hat inzwischen jemand das Konto geändert, wählen Sie **Aktuelle Version laden**. Bis zum Neuladen bleibt Ihr Entwurf erhalten.

## Verwandte Einstellungen

Wie viele E-Mails höchstens im Postausgang warten dürfen, legen Sie unter **Einstellungen › Formularschutz** fest. Die öffentliche Fußzeile jeder E-Mail und die internen Empfänger stammen aus den Angaben zum Website-Inhaber in den [Einstellungen](website.md). **Signaturen nach Sprache** finden Sie im Abschnitt **Absenderkonto**. Antworten auf Kontaktanfragen richten Sie unter [Kontakt](contact.md) ein, den Newsletter-Versand unter [Newsletter](newsletter.md).

Zurück zum [Inhaltsverzeichnis](README.md).
