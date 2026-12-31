---
{"title": "Online gehen auf Probe", "slug": "online-gehen-auf-probe", "excerpt": "Wie eine Website online geht, lässt sich auf einem Server üben, den man danach wegwirft. Unsere Probe vor Version 3.9 hat Fehler gefunden, die sonst erst im Betrieb aufgefallen wären.", "imageAlt": "Ein kleiner, schlichter grauer Rechner steht allein auf einem weißen Tisch. In ihm steckt ein einziges orangefarbenes Netzwerkkabel, im Hintergrund stehen unscharf große Serverschränke."}
---
Wenn eine Website zum ersten Mal online geht, hakt es meist an einer Stelle, an die vorher niemand gedacht hat. Bevor Version 3.9 erschien, haben wir den ganzen Weg deshalb dort durchgespielt, wo ein Fehler nichts kostet: auf einem Server, den man danach wegwirft.

## Ein Server zum Wegwerfen

Der Probeserver ist eine virtuelle Maschine, also ein Rechner, der nur als Programm auf einem Computer mit Linux läuft und sich auf einen gespeicherten Zustand zurücksetzen lässt. Sie bringen Ihre Website darauf online wie auf einem gemieteten Server und lassen danach mit Absicht geschehen, was einer Website irgendwann zustößt, vom fehlerhaften Update bis zum Verlust des ganzen Servers. Die Schritte stehen in der englischsprachigen Anleitung `docs/setup/trial-server.md`, die basic beiliegt.

## Was unsere Probe gefunden hat

Eine Sicherung war da, ließ sich aber nicht zurückspielen. Docker, das Programm, in dem die Website auf dem Server läuft, schreibt eine Meldung inzwischen klein, die basic mit großem Anfangsbuchstaben erwartete. Das hätte jeden Server mit dieser Docker-Version getroffen. Version 3.9 versteht beide Schreibweisen.

Als wir zur Probe eine Kontaktanfrage abschickten, ging die Benachrichtigung an eine erfundene Adresse aus den Startdaten, die jede neue Website mitbringt. Ein echter Mailanbieter hätte die Nachricht abgewiesen und niemand hätte von der Anfrage erfahren. Deshalb ist es in den Anleitungen jetzt ein gesonderter Schritt, die eigenen Adressen einzutragen, bevor der erste Besucher kommt.

## Wie lange es dauert

Der erste Start der Website auf dem eingerichteten Server dauerte 3 Minuten und 40 Sekunden, ein gewöhnliches Update rund anderthalb Minuten. Nach dem Verlust des Servers vergingen vom leeren Ersatzserver bis zur ersten Seite der alten Website knapp zehn Minuten, mit vorbereiteten Befehlen.
