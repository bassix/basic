# Statistik

Wie viele Besucher und Seitenaufrufe hatte Ihre Website? Welche Seiten werden am häufigsten gelesen? Die Statistik zählt Besuche ohne Cookies und ohne einzelne Personen zu identifizieren. Sie sehen auch, von welchen Websites Besucher kommen und bei welchen Adressen sie auf einer Fehlerseite landen. Unter **Statistik** in der Seitenleiste finden Sie **Auswertung** und **Einstellungen**.

Redaktion und Administration dürfen die Zahlen einsehen. Die Einstellungen sieht nur die Administration.

## Aufgaben

### Zahlen ablesen

1. Öffnen Sie **Statistik › Auswertung**. Die wichtigsten Zahlen stehen auch auf der Karte **Website-Nutzung** in der Übersicht. **Statistik öffnen** führt von dort hierher.
2. Wählen Sie oben auf der Seite **7 Tage**, **30 Tage** oder **90 Tage**. Die Auswahl gilt für alles, was darunter steht.
3. Um die Werte eines Tages abzulesen, zeigen Sie auf das Diagramm, tippen Sie es an oder nehmen Sie die Pfeiltasten. Die **Tabelle** nennt dieselben Tage in Zahlen.

Unter jeder Kennzahl steht, wie sie sich gegenüber ebenso vielen Tagen davor verändert hat. Verglichen werden nur volle Tage. Der heutige Tag läuft noch, deshalb ist er im Diagramm gepunktet. Seitenaufrufe sind die durchgezogene Linie mit gefüllten Punkten, Besucher die gestrichelte mit Ringen. Die gerade gestrichelte Linie zeigt, wie viele Seitenaufrufe es davor im Schnitt am Tag waren.

Darunter folgen drei Listen: **Meistgelesene Seiten**, **Herkunft der Besucher** und **Nicht gefundene Seiten**. Sie sehen jeweils die ersten fünf Einträge. Gibt es mehr, öffnet die Schaltfläche neben der Überschrift bis zu zehn. Sie erscheint auch, wenn eine Adresse nicht in die Zeile passt, und zeigt sie dann ungekürzt.

Enthält eine Adresse eine E-Mail-Adresse, eine Telefonnummer oder einen persönlichen Link, steht an dieser Stelle `:token`. Adressen, die sich nur dort unterscheiden, werden in einer Zeile zusammengezählt.

### Fehlerhafte Links finden

1. Öffnen Sie **Statistik › Auswertung**.
2. Unter **Nicht gefundene Seiten** steht zu jeder **Adresse**, wie viele **Aufrufe** sie hatte.
3. Korrigieren Sie den Link, der dorthin führt, oder legen Sie die fehlende Seite an (siehe [Inhalt](content.md)).

### Aufbewahrungsdauer ändern (Administration)

1. Öffnen Sie **Statistik › Einstellungen**.
2. Geben Sie unter **Tageszahlen aufbewahren für (Tage)** die gewünschte Zahl ein.
3. Wählen Sie **Speichern**.

Die regelmäßige Bereinigung entfernt ältere Tageswerte. Für abgeschlossene Tage bleiben je Tabelle die 100 größten Einträge einzeln erhalten. Die übrigen Werte werden unter „Sonstige“ zusammengezählt.

### Über das Datenschutzsignal des Browsers entscheiden (Administration)

1. Öffnen Sie **Statistik › Einstellungen**.
2. **Datenschutzsignal des Browsers beachten** ist standardmäßig eingeschaltet. Sendet ein Browser „Do Not Track“ oder „Global Privacy Control“, zählt der Besuch nicht mit.
3. Wenn Sie die Option ausschalten, bestätigen Sie im Dialog mit **Trotzdem zählen**. Diese Besucher zählen dann wie alle anderen mit.

## Zustände und ihre Bedeutung

- Bei „Das Modul Statistik ist ausgeschaltet.“ werden keine Besuche gezählt. Die Administration schaltet die Statistik unter **Module** ein.
- Die Schaltfläche für einen längeren Zeitraum ist blass, solange er nicht mehr zeigen würde als der kürzere. 30 Tage sind ab dem achten gezählten Tag wählbar, 90 Tage ab dem 31. Das Datum steht unter dem Diagramm.
- „Statistik war bis … ausgeschaltet, Vergleich ab …“ erscheint nach einer Pause. In dieser Zeit wurde nichts gezählt, ein früherer Vergleich wäre deshalb falsch. Ab dem genannten Tag ist er wieder da.
- „Vergleich mit dem Zeitraum davor ab …“ heißt, dass Ihre Website noch nicht lange genug gezählt wird. Ab dem genannten Tag sehen Sie den Vergleich.
- „Noch keine Besuche gezählt“ bedeutet, dass die Zählung läuft und der erste Besuch noch aussteht. Danach erscheinen die ersten Zahlen.
- „Seit … nichts gezählt“ erscheint, wenn auf einer sonst besuchten Website mindestens drei volle Tage lang kein Aufruf ankam. Prüfen Sie mit **Website ansehen**, ob sie erreichbar ist.
- Bei **Nicht geladen** kamen die Zahlen nicht an. Wählen Sie **Erneut versuchen**. Gespeicherte Zahlen bleiben erhalten. Tritt der Fehler immer wieder auf, nennen Sie der technischen Betreuung den Status, der dort steht.

## Fehler und ihre Behebung

- Die Besucherzahl wirkt zu hoch? Die Statistik zählt Besucher pro Tag und addiert die Tageswerte. Wer an einem anderen Tag wiederkommt, zählt erneut. Die Zahl stimmt trotzdem: Sie zählt Besuchstage, nicht Personen.
- Beim Ausschalten geht nichts verloren. Schalten Sie die Statistik unter **Module** wieder ein, um die gespeicherten Werte zu sehen. Module schaltet nur die Administration.
- Prüfen Sie eine verkürzte Aufbewahrungsdauer vor dem Speichern. Bei der nächsten Bereinigung gehen die Tage jenseits der neuen Grenze unwiederbringlich verloren.

## Verwandte Einstellungen

Die Einstellungen sieht nur die Administration. Unter **Statistik › Einstellungen** finden Sie einen Mustertext zur Zählung für Ihre Datenschutzerklärung. Sie müssen die Zählung darin erwähnen. Übernehmen Sie die passenden Passagen unter **Einstellungen › Rechtliches und Datenschutz** in Ihren Text (siehe [Einstellungen](website.md)).

Die Administration schaltet die Statistik unter **Module** ein und aus. Die Karte ist im Kapitel [Übersicht](dashboard.md) beschrieben.

Zurück zum [Inhaltsverzeichnis](README.md).
