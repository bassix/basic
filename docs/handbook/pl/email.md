# E-mail

Tutaj można sprawdzić, czy wiadomość wyszła z witryny, i w razie potrzeby wysłać ją ponownie. Lista obejmuje całą pocztę – od odpowiedzi na zapytania kontaktowe i newsletterów po zaproszenia, łącza do ustawiania hasła i powiadomienia. Tutaj też ustawia się skrzynkę, z której korzysta witryna. Na dole paska bocznego pod pozycją **E-mail** są **Skrzynka nadawcza**, **Dostarczanie** i **Ustawienia**.

Zadania z tego rozdziału wykonuje administracja, z jednym wyjątkiem: [Jak sprawdzić, czy wiadomość została wysłana](#jak-sprawdzić-czy-wiadomość-została-wysłana). Każdy, kto ma dostęp do panelu, może otworzyć sekcję **Skrzynka nadawcza**. Osoby z profilem Redakcja lub Obsługa kontaktu widzą tylko stan wiadomości z własnego obszaru. Wyłącznie profil Administracja daje dostęp do odbiorców, treści i działań oraz do stron **Dostarczanie** i **Ustawienia**. Przy pozycji **Skrzynka nadawcza** widać liczbę nieudanych wysyłek, np. „nieudane: 2”.

## Zadania

### Jak sprawdzić, czy wiadomość została wysłana

1. Proszę otworzyć **E-mail › Skrzynka nadawcza**.
2. Proszę wybrać kartę **Wszystkie**, **Problemy**, **Oczekujące** lub **Wysłane**. Karta **Kopia niezapisana** pojawia się tylko wtedy, gdy są problemy z kopiami.
3. Proszę skorzystać z pola **Szukaj odbiorcy lub tematu**. Przy profilu Redakcja lub Obsługa kontaktu pole nazywa się **Szukaj tematu** i nie znajduje odbiorców. W sekcji **Filtry** można też ograniczyć wyniki za pomocą pól **Rodzaj**, **Wysłane od** i **Wysłane do**.
4. Proszę otworzyć wiadomość. U góry widać oznaczenie stanu. Administracja widzi też w sekcji **Dostarczenie** kolejne etapy wysyłki w porządku chronologicznym. Przy profilu Redakcja lub Obsługa kontaktu zamiast tego pojawia się komunikat „Uprawnienia pozwalają wyświetlać tylko stan wiadomości.”

W razie problemu administracja znajdzie w ramce u góry przyczynę i wskazówkę, np. „Proszę sprawdzić adres odbiorcy.”

### Jak ponowić wysyłkę

1. W sekcji **Skrzynka nadawcza** proszę otworzyć wiadomość.
2. Proszę wybrać **Wyślij ponownie** i potwierdzić.
3. Aby śledzić przebieg wysyłki, proszę wybrać **Otwórz nową wiadomość**.

Nowa wiadomość powstaje na podstawie danych źródłowych, dlatego jej treść może się różnić od pierwotnej. Poprzednia pozostaje na liście. Jeśli wynik wysyłki jest nieznany, proszę najpierw zapytać odbiorcę, czy dostał wiadomość. Pozwoli to uniknąć podwójnej wysyłki. Jeśli dane źródłowe zostały trwale usunięte, np. komentarz, wiadomości nie da się wysłać ponownie.

### Jak obejrzeć wysłaną wiadomość

Po otwarciu wiadomości w sekcji **Treść** znajdą Państwo **Podgląd HTML** i **Podgląd w zwykłym tekście**. Opcja **Pobierz .eml** zapisuje wiadomość w pliku. System nigdy nie przechowuje treści wiadomości z osobistym łączem, takich jak zaproszenia i wiadomości do zmiany hasła, więc nie da się ich podejrzeć. Tak samo jest z powiadomieniem o komentarzu lub o przypisanym zapytaniu kontaktowym, gdy komentarz, konto jego autora lub zapytanie zostaną trwale usunięte: pozycja zostaje na liście z odbiorcą, czasem i stanem, ale bez tematu i treści.

W sekcji **Szczegóły techniczne** administracja znajdzie **ID wiadomości**. Przycisk **Kopiuj** umieszcza je w schowku. Identyfikuje ono tę jedną wiadomość na każdym serwerze pocztowym. Wystarczy podać je swojemu dostawcy poczty lub dostawcy odbiorcy, aby odnalazł wiadomość w swoim dzienniku. To długi ciąg liter i cyfr, po którym następuje domena Państwa adresu nadawcy, np. `<01a2…@panstwa-domena.pl>`. W wiadomościach sprzed wersji 3.12 na końcu widnieje `@basic.invalid`.

### Jak skonfigurować konto nadawcy

1. Proszę otworzyć **E-mail › Ustawienia**. Sekcja **Konto nadawcy** jest pierwsza.
2. W sekcji **Tożsamość konta** proszę wypełnić pola **Nazwa konta** i **Nazwa nadawcy**. Drugą nazwę zobaczą odbiorcy.
3. W sekcji **Poczta wychodząca (SMTP)** proszę wpisać dane od dostawcy poczty w polach **Host serwera**, **Port**, **Zabezpieczenie połączenia** (TLS, STARTTLS lub NONE), **Nazwa użytkownika** i **Nowe hasło**.
4. Na końcu każdej zmienionej sekcji proszę wybrać **Zapisz**.
5. W sekcji **Weryfikacja SMTP** proszę wybrać **Zweryfikuj i aktywuj SMTP**. Powodzenie potwierdzi komunikat „Weryfikacja SMTP powiodła się, a konto zostało wybrane.”
6. W sekcji **Wyślij wiadomość testową** proszę wskazać adres w polu **E-mail odbiorcy** i wybrać **Wyślij test**.

Adresy testowe to adresy odbiorców wewnętrznych z danych właściciela strony (rozdział [Ustawienia](website.md)). Jeśli lista jest pusta, proszę najpierw dodać tam odbiorcę. Przy późniejszych zmianach puste pole **Nowe hasło** pozwala zachować dotychczasowe hasło.

### Jak zapisywać kopie w folderze wysłanych wiadomości

1. Proszę otworzyć **E-mail › Ustawienia** i przejść do sekcji **Poczta przychodząca**. Pola **Poczta przychodząca (IMAP)** proszę wypełnić tak jak przy poczcie wychodzącej. W polu **Zabezpieczenie połączenia** proszę wybrać TLS, a w polu **Port** wpisać 993; STARTTLS nie jest obsługiwane do odczytu poczty, o czym przypomina tekst pod polem **Zabezpieczenie połączenia**. Następnie proszę wybrać **Zapisz**.
2. W sekcji **Sprawdź IMAP i foldery** proszę wybrać **Sprawdź IMAP**. Pojawią się wtedy foldery skrzynki. To jeszcze nie dowodzi, że kopie są zapisywane: usługa w tle musi działać z tym samym PHP. Jeśli kopia nie zostanie zapisana, **Skrzynka nadawcza** poda przyczynę.
3. Proszę ustawić pole **Kopia wysłanych wiadomości** na **Zapisuj przez IMAP** i wskazać folder w polu **Folder Wysłane (IMAP)**.
4. Proszę wybrać **Zapisz**.

Jeśli dostawca poczty sam zapisuje kopie, proszę wybrać **Kopię zapisuje dostawca poczty**. Przy ustawieniu **Bez automatycznej kopii** witryna nie zapisuje kopii.

### Jak wstrzymać wysyłkę

1. Proszę otworzyć **E-mail › Ustawienia**. W sekcji **Zasady wysyłania i odpowiadania** proszę zaznaczyć **Wstrzymaj wysyłanie** i wybrać **Zapisz**.
2. Aby wznowić wysyłkę, proszę usunąć zaznaczenie i ponownie zapisać ustawienia.

W czasie przerwy oczekujące wiadomości pozostają w kolejce.

### Jak ograniczyć liczbę wiadomości na godzinę

1. Proszę otworzyć **E-mail › Ustawienia** i przejść do sekcji **Limit wysyłania**.
2. W polu **Wysłane maile na godzinę** proszę wpisać liczbę całkowitą i wybrać **Zapisz**.

Liczą się wszystkie wiadomości z witryny, także newslettery. Po osiągnięciu limitu kolejne czekają w sekcji **Skrzynka nadawcza** i wychodzą później. Dostawca poczty też ma swój limit, dlatego proszę wybrać mniejszą liczbę.

### Jak sprawdzić domenę nadawcy i zablokowane adresy

1. Proszę otworzyć **E-mail › Dostarczanie**.
2. W sekcji **Domena nadawcy** proszę sprawdzić wyniki dla SPF, DKIM, DMARC i MX. Możliwe oznaczenia to **Znaleziono**, **Brak**, **Wymaga uwagi** i **Nie sprawdzono**. Po zmianach u dostawcy proszę wybrać **Sprawdź ponownie**.
3. Jeśli na dany adres znów ma trafiać poczta, w sekcji **Zablokowane adresy** proszę go zaznaczyć i wybrać **Zdejmij blokadę**.

System blokuje adres, gdy w ciągu 7 dni wrócą dwie różne wiadomości wysłane na ten adres. Kolejna wiadomość nie wychodzi, ponieważ adres znajduje się na liście blokad. Lista pokazuje adres tylko wtedy, gdy ktoś w witrynie go używa (konto, oczekująca rejestracja, klient, subskrybent) albo gdy **Skrzynka nadawcza** zawiera jeszcze wiadomość na ten adres. W przeciwnym razie w pozycji widać **Usunięty adres**, a blokada działa dalej. Dzieje się tak od razu, gdy osoba zmieni adres lub zostanie trwale usunięta. Nie trzeba niczego porządkować: po użyciu opcji **Zdejmij blokadę** poczta znów może trafiać na ten adres.

Gdy wraca wiele wiadomości z newsletterem, wysyłka newslettera zostaje wstrzymana. W ramce pojawia się opcja **Wznów wysyłkę newslettera**. Przy starej liście może wystarczyć jeden newsletter. Przed wznowieniem proszę uporządkować listę (rozdział [Newsletter](newsletter.md)). Wiadomości kontaktowe i systemowe nadal wychodzą.

### Co zrobić, gdy serwer poczty nie odpowiada

Strona czeka kilka sekund na skrzynkę podaną w części **Poczta przychodząca (IMAP)**, a potem pracuje dalej. Wiadomości nadal są wysyłane, bo służy do tego serwer z części **Poczta wychodząca (SMTP)**. Kolejne próby odbywają się bez Państwa udziału:

- Odpowiedzi i zwrócone wiadomości są pobierane mniej więcej w ciągu minuty, gdy serwer znów odpowie.
- Kopia do folderu wysłanych wiadomości czeka. Na stronie wiadomości część **Dostarczenie** pokazuje **Kopia oczekuje** i przyczynę. Następna próba odbywa się po minucie, dalsze po coraz dłuższych przerwach, najwyżej sześciogodzinnych. Po trzech dniach przy wiadomości widać **Kopia niezapisana**.

1. Proszę wybrać **Sprawdź IMAP**. Jeśli komunikat mówi, że serwer poczty nie odpowiada, należy sprawdzić **Host serwera**, **Port** i **Zabezpieczenie połączenia**.
2. Jeśli dane są poprawne, proszę zapytać dostawcę poczty o awarię.
3. Gdy serwer odpowie, proszę otworzyć każdą wiadomość oznaczoną **Kopia niezapisana** i wybrać **Zapisz kopię ponownie**.

Komunikat może też informować, że strona nie może otworzyć skrzynki na tym serwerze, ponieważ brakuje funkcji PHP. Dane dostępu nie są wtedy przyczyną, a wiadomości nadal są wysyłane. Proszę otworzyć w komunikacie **Szczegóły**, poprosić dostawcę hostingu o to, co tam podano, i ponownie wybrać **Sprawdź IMAP**.

## Stany i ich znaczenie

| Oznaczenie | Znaczenie |
|---|---|
| Oczekująca | Wiadomość czeka w kolejce. |
| Wysyłanie | Trwa przekazywanie wiadomości do serwera pocztowego. |
| Wysłana | Serwer przyjął wiadomość. Nie potwierdza to, że trafiła do skrzynki odbiorcy. |
| Niewysłana | Wysyłka się nie udała. Na stronie widać przyczynę. W środowisku produkcyjnym brak odbiorcy lub zastrzeżona domena blokuje tylko to powiadomienie. Popraw adres odbiorcy w danych właściciela strony. |
| Niepotwierdzona | Nie wiadomo, czy wiadomość wyszła. |
| Niemożliwa do dostarczenia | Serwer odbiorcy zwrócił wiadomość po pewnym czasie. Na stronie widać komunikat „Ta wiadomość wróciła jako niemożliwa do dostarczenia”. |
| Odrzucona | Serwer odbiorcy odmówił przyjęcia wiadomości zgodnie ze swoimi zasadami. |
| Opóźniona | Wiadomość jeszcze nie dotarła. Kolejna próba nastąpi automatycznie. |
| Wstrzymana | Wysyłkę wstrzymano lub osiągnięto limit. |
| Anulowana | Wysyłkę odwołano, zanim wiadomość wyszła, i nie zostanie ona wysłana. Tak jest np. z oczekującym powiadomieniem o komentarzu, który trwale usunięto. |
| Tryb testowy | Ta instalacja nie doręcza poczty odbiorcom. |
| Kopia niezapisana | Wiadomość wyszła, ale nie udało się zapisać kopii w folderze wysłanych. |

W ustawieniach przy każdym połączeniu widać wynik kontroli (**Połączenie zweryfikowane** lub **Niezweryfikowane**) i informację o haśle (**Hasło zapisane** lub **Brak zapisanego hasła**).

## Błędy i sposoby ich naprawy

- Po zmianie serwera, portu, nazwy użytkownika lub hasła trzeba ponownie sprawdzić konto. Proszę jeszcze raz wybrać **Zweryfikuj i aktywuj SMTP**.
- Jeśli przyciski weryfikacji i wysyłki testowej są wyszarzone, proszę najpierw zapisać zmiany.
- Jeśli widać **Kopia niezapisana**, proszę zweryfikować IMAP i sprawdzić folder, a następnie otworzyć wiadomość i wybrać **Zapisz kopię ponownie**. Nie spowoduje to ponownej wysyłki.
- Jeśli w trakcie edycji ktoś zmienił konto, proszę wybrać **Wczytaj najnowszą wersję**. Do chwili ponownego wczytania Państwa szkic pozostanie dostępny.

## Powiązane ustawienia

W sekcji **Ustawienia › Ochrona formularzy** ustala się, ile wiadomości może czekać na wysłanie. Z danych właściciela strony pochodzą publiczna stopka każdej wiadomości i lista odbiorców wewnętrznych (rozdział [Ustawienia](website.md)). W sekcji **Konto nadawcy** są też **Podpisy w poszczególnych językach**. Ustawienia odpowiedzi na zapytania kontaktowe opisuje rozdział [Kontakt](contact.md), a wysyłkę newslettera rozdział [Newsletter](newsletter.md).

Powrót do [spisu treści podręcznika](README.md).
