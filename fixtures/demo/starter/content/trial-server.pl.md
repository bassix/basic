---
{"title": "Próba generalna przed publikacją witryny", "slug": "proba-generalna-przed-publikacja-witryny", "excerpt": "Publikację witryny można przećwiczyć na serwerze, który potem się wyrzuca. Nasza próba przed wersją 3.9 ujawniła błędy, które inaczej wyszłyby na jaw dopiero w trakcie zwykłej pracy.", "imageAlt": "Mały, prosty szary komputer stoi samotnie na białym stole. Wpięty jest do niego jeden pomarańczowy kabel sieciowy, a w tle widać duże, nieostre szafy serwerowe."}
---
Gdy witryna po raz pierwszy trafia do sieci, kłopot pojawia się zwykle tam, gdzie nikt się go nie spodziewał. Dlatego przed wydaniem wersji 3.9 przeszliśmy całą drogę tam, gdzie błąd nic nie kosztuje: na serwerze, który potem się wyrzuca.

## Serwer do wyrzucenia

Serwer próbny to maszyna wirtualna, czyli komputer, który istnieje tylko jako program na komputerze z Linuksem i który można przywrócić do zapisanego stanu. Publikują na nim Państwo swoją witrynę tak samo jak na wynajętym serwerze, a potem celowo wywołują to, co witrynie prędzej czy później się przydarza, od wadliwej aktualizacji po utratę całego serwera. Kolejne kroki opisuje dołączony do basic przewodnik `docs/setup/trial-server.md`, napisany po angielsku.

## Co wykazała nasza próba

Mieliśmy kopię zapasową, ale nie dało się jej przywrócić. Docker, czyli program, w którym witryna działa na serwerze, zapisuje teraz małą literą komunikat, w którym basic oczekiwał wielkiej litery. Przywracanie nie powiodłoby się więc na żadnym serwerze z tą wersją Dockera. Wersja 3.9 rozpoznaje oba zapisy.

Gdy na próbę wysłaliśmy zapytanie kontaktowe, powiadomienie poszło na zmyślony adres z danych startowych, które dostaje każda nowa witryna. Prawdziwy dostawca poczty odrzuciłby tę wiadomość i nikt nie dowiedziałby się o zapytaniu. Dlatego wpisanie własnych adresów jest teraz w przewodnikach osobnym krokiem, jeszcze przed pierwszym odwiedzającym.

## Ile to trwa

Na skonfigurowanym serwerze pierwsze uruchomienie witryny trwało 3 minuty i 40 sekund, a zwykła aktualizacja około półtorej minuty. Po utracie serwera od pustej maszyny zastępczej do pierwszej strony dawnej witryny minęło niespełna dziesięć minut, przy poleceniach przygotowanych zawczasu.
