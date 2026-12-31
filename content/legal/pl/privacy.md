<!-- Template, not legal advice. Adapt to the operator and obtain qualified legal review before publication. -->

# Polityka prywatności

Niniejszy wzór opisuje standardowe przetwarzanie danych w ramach {{site.siteName}} zgodnie z RODO, w przypadku operatora mającego siedzibę w Niemczech. Przed publikacją należy uzupełnić każde oznaczone pole i dostosować tekst do faktycznego hostingu, usług poczty elektronicznej, celów i praktyk usuwania danych. Puste pola dotyczące operatora nie zastępują obowiązkowych informacji.

## Administrator i kontakt w sprawach ochrony danych

| Element | Dane |
|---|---|
| Administrator | {{operator.public.legalName}} |
| Ulica i numer domu | {{operator.public.address.street}} {{operator.public.address.houseNumber}} {{operator.public.address.addressSuffix}} |
| Kod pocztowy i miejscowość | {{operator.public.address.postalCode}} {{operator.public.address.city}} |
| Kraj | {{operator.public.address.countryCode}} |
| Inspektor ochrony danych, jeśli został wyznaczony | {{operator.public.details.dpoName}} |
| E-mail | {{operator.public.email}} |
| Telefon | {{operator.public.phone}} |
| Komórka | {{operator.public.mobile}} |
| WhatsApp, jeśli jest oferowany | {{operator.public.whatsapp}} |

Elektroniczne dane kontaktowe są przesyłane w postaci maskowanej, aby ograniczyć ich automatyczne zbieranie, a następnie wyświetlane za pomocą JavaScriptu po załadowaniu strony. [W RAZIE POTRZEBY UZUPEŁNIĆ: dane kontaktowe wyznaczonego inspektora ochrony danych.]

## Hosting i logi serwera

Aby udostępniać tę witrynę i chronić ją przed atakami, infrastruktura przetwarza dane połączenia, w tym adres IP, metodę żądania, żądaną ścieżkę, status odpowiedzi i techniczne informacje o czasie. W zależności od wdrożenia adres zapisany w logach może być adresem połączenia serwera proxy albo adresem odwiedzającego. Przetwarzanie adresu IP nie oznacza automatycznie anonimizacji. Faktycznie rejestrowane pola i okresy usuwania danych podano poniżej.

Podstawą prawną jest art. 6 ust. 1 lit. f RODO: nasz prawnie uzasadniony interes w prowadzeniu bezpiecznej i niezawodnej witryny. Standardowy format logów dostępu pomija parametry zapytania; dodatkowe logi hostingu, błędów i bezpieczeństwa zależą od faktycznego środowiska.

| Element | Dane |
|---|---|
| Dostawca hostingu | {{operator.public.details.hostingProvider}} |
| Kraj hostingu | {{operator.public.details.hostingCountry}} |
| Faktyczne logi, pola danych i okres przechowywania | [DO UZUPEŁNIENIA: każde miejsce zapisu logów, zbierane pola, uzasadniony okres przechowywania i procedura usuwania.] |

## Pliki cookie i pamięć lokalna

Standardowa aplikacja przechowuje poniższe informacje dotyczące preferencji lub autoryzowanego dostępu. § 25 TDDDG dotyczy pamięci lokalnej tak samo jak plików cookie. Dostęp ściśle niezbędny do funkcji wyraźnie żądanej przez użytkownika może podlegać § 25 ust. 2 pkt 2; w pozostałych przypadkach wymagana jest uprzednia zgoda. Należy ocenić, czy wyjątek obejmuje daną trwałą preferencję, biorąc pod uwagę faktyczną usługę i okres przechowywania. Brak reklam nie oznacza ogólnego zwolnienia z obowiązku uzyskania zgody.

| Nazwa | Cel i moment zapisu | Okres przechowywania |
|---|---|---|
| `bx_scheme` | Cookie; odwiedzający wybierają tryb jasny lub ciemny; zapamiętuje wygląd (tryb systemowy usuwa cookie) | 1 rok |
| `bx_theme` | Cookie; odwiedzający wybierają motyw kolorystyczny; zapamiętuje wygląd | 1 rok |
| `bx_lang` | Cookie; odwiedzający wybierają język witryny; zapamiętuje język | 1 rok |

<!-- cookie-notice -->
| `bx_consent` | Cookie; odwiedzający zapisują komunikat; zapamiętuje jego wersję i wybór mediów zewnętrznych | 180 dni |
<!-- /cookie-notice -->

| `__Host-bx_session` | Cookie; konta logują się; utrzymuje uprawniony dostęp | Do końca sesji przeglądarki; limit bezczynności na serwerze 12 godzin |
| `bx_session` | Cookie; alias deweloperski __Host-bx_session dla kont logujących się przez HTTP; utrzymuje uprawniony dostęp | Do końca sesji przeglądarki; limit bezczynności na serwerze 12 godzin |
| `__Host-bx_remember` | Cookie; konta wybierają „zapamiętaj mnie” przy logowaniu; przywraca uprawniony dostęp | Okres ustawiony przez operatora, domyślnie 14 dni; odnawiany przy użyciu |
| `__Host-bx_customer` | Cookie; klienci logują się w strefie klienta, jeśli witryna ją udostępnia; utrzymuje uprawniony dostęp | Do końca sesji przeglądarki; limit bezczynności na serwerze 12 godzin |
| `bx_customer` | Cookie; alias deweloperski pliku cookie strefy klienta dla klientów logujących się przez HTTP; utrzymuje uprawniony dostęp | Do końca sesji przeglądarki; limit bezczynności na serwerze 12 godzin |
| `__Host-bx_customer_remember` | Cookie; klienci wybierają „nie wylogowuj mnie” przy logowaniu w strefie klienta; przywraca uprawniony dostęp | Okres ustawiony przez operatora, domyślnie 14 dni; odnawiany przy użyciu |
| `bx_admin_lang` | Pamięć lokalna; odwiedzający panel wybierają język lub przechodzą z witryny linkiem z językiem; zapamiętuje język panelu | Do usunięcia lub wyczyszczenia pamięci przeglądarki |
| `bx_admin_sidebar:*` | Pamięć lokalna; odwiedzający panel zwijają pasek boczny; zapamiętuje układ nawigacji | Do usunięcia lub wyczyszczenia pamięci przeglądarki |
| `bx_admin_hints:*` | Pamięć lokalna; zalogowani pracownicy otwierają lub zamykają wskazówki; zapamiętuje otwarte wskazówki dla konta | Do usunięcia lub wyczyszczenia pamięci przeglądarki |
| `bx_media_view:*` | Pamięć lokalna; zalogowani pracownicy wybierają siatkę lub listę mediów; zapamiętuje widok dla konta | Do usunięcia lub wyczyszczenia pamięci przeglądarki |
| `bx_media_page_size:*` | Pamięć lokalna; zalogowani pracownicy wybierają rozmiar strony mediów; zapamiętuje liczbę pozycji na stronie dla konta (starszy klucz Media) | Do usunięcia lub wyczyszczenia pamięci przeglądarki |
| `bx_admin_list_page_size:*` | Pamięć lokalna; po zmianie ustawień listy przez zalogowanych pracowników; zapamiętuje dla danej listy i konta liczbę pozycji na stronie oraz, jeśli lista na to pozwala, gęstość wierszy i ukryte kolumny | Do usunięcia lub wyczyszczenia pamięci przeglądarki |
| `bx_listing_view` | Pamięć lokalna; odwiedzający wybierają siatkę lub listę bloga albo aktualności; zapamiętuje układ listy | Do usunięcia lub wyczyszczenia pamięci przeglądarki |

[DO UZUPEŁNIENIA: opisz właściwy wyjątek dotyczący przechowywania danych albo uzyskaj zgodę przed zastosowaniem pamięci, która jej wymaga; uwzględnij dodatkowe pliki cookie i pamięć używane przez rozszerzenia projektu.] Można usunąć lub ograniczyć pamięć za pomocą przeglądarki. Blokowanie niezbędnych plików cookie może uniemożliwić logowanie; blokowanie pamięci preferencji może uniemożliwić zapamiętanie wyborów. Niezbędne przetwarzanie danych osobowych opiera się na art. 6 ust. 1 lit. f RODO albo na art. 6 ust. 1 lit. b, jeśli jest wymagane w związku z umową; przetwarzanie oparte na zgodzie opiera się na art. 6 ust. 1 lit. a.

## Czcionki i dodatkowe usługi

Standardowa aplikacja udostępnia czcionki z tej witryny i nie zawiera reklamowych narzędzi śledzących ani usługi pomiaru oglądalności. Usługi na poziomie hostingu i rozszerzenia projektu należy opisać osobno, jeśli są używane. [DO UZUPEŁNIENIA, JEŚLI DOTYCZY: faktycznie używane narzędzia analityczne, osadzone usługi, informacje o zgodzie i odbiorcach.]

## Zapytania kontaktowe i komunikacja

Gdy korzystają Państwo z formularza kontaktowego lub innych oferowanych kanałów, przetwarzamy przekazane informacje, w tym imię i nazwisko, dane kontaktowe, temat, wiadomość, język i inne pola formularza, aby obsłużyć zapytanie i udzielić odpowiedzi. Pola oznaczone jako obowiązkowe są niezbędne do skorzystania z danego kanału; bez nich nie można wysłać formularza. Pozostałe informacje są dobrowolne. Prosimy nie przesyłać informacji wrażliwych bez wcześniejszego uzgodnienia odpowiedniego kanału.

W przypadku zapytań niezbędnych do wykonania zawartej z Państwem umowy lub podjęcia działań przed zawarciem umowy na Państwa żądanie podstawą prawną jest art. 6 ust. 1 lit. b RODO. W przypadku pozostałych zapytań zastosowanie ma art. 6 ust. 1 lit. f, dotyczący naszego interesu w odpowiadaniu na korespondencję. Obowiązki ustawowego przechowywania danych, jeśli mają zastosowanie, opierają się na art. 6 ust. 1 lit. c. Wiadomości mogą być przechowywane w aplikacji i przekazywane odpowiedzialnemu zespołowi za pośrednictwem naszej usługi pocztowej. Jeśli ta funkcja jest włączona, może zostać wysłane opcjonalne potwierdzenie. Usunięcie rekordu z aplikacji samo w sobie nie usuwa kopii ze skrzynek pocztowych ani kopii zapasowych.

## Ochrona przed spamem i nadużyciami

Aby ograniczać automatyczne wysyłanie, zduplikowane wiadomości i nieautoryzowane logowania, przetwarzamy dane połączenia, czas żądania, tokeny formularzy, liczniki i wartości skrótu kryptograficznego obliczone z użyciem klucza na podstawie danych klienta i wiadomości. Takie wartości skrótu nie są automatycznie anonimowe. Kontrole bezpieczeństwa mogą ograniczyć, odrzucić albo wstrzymać żądanie do czasu jego sprawdzenia. Jeśli nie można wysłać prawidłowej wiadomości, należy skorzystać z innego kanału kontaktu podanego powyżej. Podstawą prawną jest art. 6 ust. 1 lit. f RODO, służący ochronie dostępności, kont i odbiorców przed nadużyciami.

## Konta na zaproszenie, logowanie i sprawdzanie haseł

W przypadku zaproszonych użytkowników przetwarzamy identyfikatory kont, imiona i nazwiska, służbowe dane kontaktowe, uprawnienia, status konta, dane sesji i zdarzenia związane z bezpieczeństwem. Dane początkowe mogą pochodzić od upoważnionego administratora lub organizacji zapraszającej, a nie bezpośrednio od Państwa. Wiadomości z zaproszeniem i dotyczące resetowania hasła są wysyłane na adres przypisany do konta. Hasła i tokeny linków są przechowywane w postaci skrótów; sesja identyfikuje autoryzowanego użytkownika.

Podstawa prawna dotycząca konta zależy od faktycznej relacji: art. 6 ust. 1 lit. b, jeśli jest to niezbędne do wykonania umowy zawartej z daną osobą, właściwe przepisy prawa pracy, jeśli mają zastosowanie, oraz art. 6 ust. 1 lit. f w celu zabezpieczenia i administrowania autoryzowanym dostępem. [DO UZUPEŁNIENIA: właściwa relacja, dokładna podstawa prawna przetwarzania danych konta, organizacja będąca źródłem danych i okres przechowywania; odbiorcom zaproszeń należy przekazać informacje wymagane na podstawie art. 14.]

Podczas ustawiania lub zmiany hasła standardowe sprawdzenie hasła łączy się z usługą Pwned Passwords prowadzoną przez Superlative Enterprises Pty Ltd w Australii. Nasz serwer wysyła tylko pierwszych pięć znaków skrótu hasła, a nie samo hasło, pełny skrót ani adres e-mail przypisany do konta. Dostawca otrzymuje żądanie serwera i jego metadane połączenia; nie jest to bezpośrednie połączenie z Państwa przeglądarki. Celem jest ochrona kont przed znanymi hasłami, które zostały przejęte; podstawą jest art. 6 ust. 1 lit. f RODO. [DO UZUPEŁNIENIA: faktyczna konfiguracja usługi, miejsca przetwarzania przez dostawcę i zabezpieczenia dotyczące ewentualnych transferów międzynarodowych.] Informacje dostawcy: [Informacje o prywatności Pwned Passwords](https://haveibeenpwned.com/Privacy).

## Odbiorcy i przetwarzanie międzynarodowe

Odbiorcami mogą być upoważnieni pracownicy, dostawcy hostingu i usług poczty elektronicznej oraz opisany powyżej dostawca usługi sprawdzania haseł. Jeśli dostawca działa jako podmiot przetwarzający, wymagana jest umowa zgodna z art. 28 RODO. Ujawnienie wymagane przepisami prawa jest oceniane odrębnie. Jeśli korzystają Państwo z oferowanego komunikatora zewnętrznego, ten serwis również przetwarza Państwa dane; alternatywą jest e-mail lub formularz kontaktowy.

[DO UZUPEŁNIENIA: wskaż faktycznego dostawcę poczty elektronicznej i pozostałych odbiorców, ich cele oraz miejsca przetwarzania, w tym każdy oferowany komunikator. W przypadku każdego transferu danych osobowych poza EOG wskaż właściwą decyzję stwierdzającą odpowiedni stopień ochrony albo inny zgodny z prawem mechanizm, taki jak właściwe zabezpieczenia na podstawie art. 46, oraz sposób uzyskania ich kopii. Nie zakładaj, że stosowanie skrótów kryptograficznych przez dostawcę lub adres hostingu w UE wyklucza przetwarzanie międzynarodowe.]

## Okres przechowywania i usuwanie danych

Okres przechowywania zależy od celu, trwającej korespondencji, ustawowych obowiązków przechowywania oraz potrzeby ustalenia, dochodzenia lub obrony roszczeń. Poniższy harmonogram obejmuje również kopie w skrzynkach pocztowych i ograniczony okres przechowywania kopii zapasowych. [DO UZUPEŁNIENIA: przed publikacją ustal, uzasadnij i zastosuj faktyczne okresy.]

| Dane | Okres albo kryterium usunięcia |
|---|---|
| Logi dostępu, błędów i bezpieczeństwa | [DO UZUPEŁNIENIA: faktyczne okresy i usuwanie.] |
| Zwykłe zapytania kontaktowe i korespondencja | [DO UZUPEŁNIENIA: okres po ostatecznym rozpatrzeniu; wskaż właściwe obowiązki przechowywania i ograniczone dalsze przechowywanie.] |
| Spam poddany kwarantannie | Po 30 dniach od otrzymania spam trafia do kosza. Przywrócenie rozpoczyna okres 30 dni od nowa. Tylko operator usuwa go trwale, opróżniając kosz. |
| Rekordy nieudanej kolejki poczty | 90 dni od utworzenia, a następnie podczas najbliższego uruchomienia zaplanowanego zadania czyszczącego; nie obejmuje to zaakceptowanej poczty ani kopii w skrzynkach pocztowych |
| Konta, zaproszenia i rekordy resetowania hasła | [DO UZUPEŁNIENIA: cykl życia konta oraz usuwanie wykorzystanych, wygasłych lub unieważnionych rekordów; samo wygaśnięcie linku nie oznacza usunięcia.] |
| Sesje, skrzynki pocztowe i kopie zapasowe | [DO UZUPEŁNIENIA: czyszczenie po stronie serwera, okresy przechowywania w skrzynkach pocztowych, rotacja kopii zapasowych i postępowanie z usuniętymi danymi po przywróceniu kopii.] |

[DO UZUPEŁNIENIA PRZED PUBLIKACJĄ: sprawdź, czy zaplanowane zadanie czyszczące jest aktywne w faktycznym wdrożeniu; podane okresy zależą od jego uruchamiania i nie gwarantują codziennego usuwania danych.]

## Państwa prawa

Z zastrzeżeniem mających zastosowanie warunków mogą Państwo żądać dostępu do danych, ich sprostowania, usunięcia i ograniczenia przetwarzania na podstawie art. 15–18 RODO. Art. 20 przewiduje prawo do przenoszenia danych w odniesieniu do odpowiedniego zautomatyzowanego przetwarzania opartego na zgodzie lub umowie. Jeśli przetwarzanie odbywa się na podstawie zgody, mogą ją Państwo wycofać na przyszłość bez wpływu na zgodność z prawem wcześniejszego przetwarzania. W sprawie żądań prosimy skontaktować się z administratorem za pomocą podanych wyżej kanałów; odpowiedź jest zazwyczaj udzielana w ciągu miesiąca, z uzasadnionym przedłużeniem, jeśli dopuszcza je art. 12.

**Prawo do sprzeciwu:** na podstawie art. 21 mogą Państwo wnieść sprzeciw, z przyczyn związanych z Państwa szczególną sytuacją, wobec przetwarzania opartego na prawnie uzasadnionym interesie. Zaprzestaniemy takiego przetwarzania, chyba że zachodzą ustawowe podstawy do jego kontynuowania, w tym nadrzędne, ważne prawnie uzasadnione podstawy lub potrzeba ustalenia, dochodzenia albo obrony roszczeń.

## Skargi i decyzje zautomatyzowane

Na podstawie art. 77 RODO mogą Państwo wnieść skargę do organu nadzorczego ds. ochrony danych, w szczególności w państwie członkowskim zwykłego pobytu lub pracy albo w państwie członkowskim, w którym doszło do domniemanego naruszenia. [DO UZUPEŁNIENIA: nazwa i strona internetowa właściwego organu.] Wniesienie skargi nie wymaga wcześniejszego kontaktu z nami.

[DO POTWIERDZENIA PRZEZ OPERATORA: sprawdź, czy faktyczne wdrożenie nie podejmuje decyzji opartych wyłącznie na zautomatyzowanym przetwarzaniu, które wywołują skutki prawne lub w podobny sposób istotnie wpływają na Państwa sytuację w rozumieniu art. 22.]

Filtry nadużyć i sprawdzanie haseł podejmują techniczne decyzje dotyczące bezpieczeństwa; profilowanie właściwe dla danego projektu lub istotne decyzje zautomatyzowane wymagają odrębnej oceny i dodatkowych informacji. Niniejszą informację należy weryfikować za każdym razem, gdy zmieniają się usługi lub przetwarzanie danych.

<!-- section:newsletter -->

## Newsletter

Wysyłamy wiadomości e-mailem wyłącznie za zgodą odbiorcy (art. 6 ust. 1 lit. a RODO). Przetwarzamy adres e-mail, opcjonalne imię i nazwisko, język i wybrane tematy. Procedura double opt-in wymaga potwierdzenia linku w wiadomości potwierdzającej przed rozpoczęciem wysyłki newslettera.

W centrum preferencji można zmienić lub usunąć imię i nazwisko. Po rezygnacji imię i nazwisko pozostaje zapisane tak długo, jak przechowywany jest rekord subskrybenta; usunięcie rekordu usuwa również te dane.

Rejestr zgody obejmuje żądanie, potwierdzenie i wycofanie zgody, ich czas, cel, język, źródło oraz wersję treści zgody (skrót dokładnie wyświetlonego tekstu). Rejestrowane są również zmiany tematów. Rejestr nie zawiera adresu IP, danych przeglądarki ani ich skrótów.

Korzystamy z adresu do wycofania zgody. Niepotwierdzone zapisy przenosimy do kosza 14 dni po ostatniej wiadomości potwierdzającej; zapisy internetowe bez wysłanej wiadomości po 7 dniach, takie importy po 56 dniach. Operator usuwa je następnie trwale z kosza. Dowody zgody osób, które raz potwierdziły zapis, pozostają po wycofaniu zgody aż do usunięcia. [DO UZUPEŁNIENIA: Określić i wdrożyć okres przechowywania dowodów po wycofaniu zgody oraz potwierdzić działający harmonogram czyszczenia.]

Każdy newsletter zawiera link rezygnacji jednym kliknięciem oraz link do centrum preferencji, gdzie można zmienić język i tematy lub wycofać zgodę. Wycofanie zgody nie wpływa na zgodność wcześniejszego przetwarzania z prawem. Nie mierzymy otwarć ani kliknięć newslettera.

Podmiot przetwarzający pocztę/serwer przekazujący: {{operator.public.details.hostingProvider}}. [DO UZUPEŁNIENIA: Sprawdzić rzeczywistego dostawcę poczty, umowę powierzenia, miejsca przetwarzania i zabezpieczenia transferów poza EOG; zastąpić dostawcę, jeśli różni się od dostawcy hostingu.]

<!-- /section:newsletter -->

<!-- section:customers -->

## Konto klienta

Przy rejestracji zapisujemy Państwa adres e-mail, opcjonalne imię i nazwisko, język i czas rejestracji w celu obsługi konta (art. 6 ust. 1 lit. b RODO). Skrót hasła zapisujemy dopiero po potwierdzeniu adresu i wybraniu hasła; czasy logowania zapisujemy podczas logowania. Niezbędny plik cookie sesji utrzymuje zalogowanie.

Niepotwierdzona rejestracja trafia do kosza po 14 dniach. Jej przywrócenie rozpoczyna nowy 14-dniowy okres potwierdzenia. Przeniesienie konta do kosza nie usuwa jego danych. Przechowujemy dane do czasu ich trwałego usunięcia z kosza przez operatora; mogą Państwo skontaktować się z nami i poprosić o usunięcie danych. Żadna zaplanowana reguła nie usuwa konta.

### Zapisane adresy

Przechowujemy adresy pocztowe i opcjonalne numery telefonów, aby umożliwić zarządzanie książką adresową.

Można pobrać te dane i usunąć poszczególne adresy. Zamknięcie konta usuwa kartę klienta i zapisane adresy.

<!-- /section:customers -->

<!-- section:comments -->

## Komentarze do wpisów

Gdy komentujesz, przetwarzamy imię lub pseudonim, adres e-mail gościa, treść i czas przesłania. Komentarze klientów są powiązane z kontem, bez kopiowania adresu e-mail do komentarza. Moderacja służy dyskusji i zapobieganiu nadużyciom na podstawie prawnie uzasadnionego interesu, art. 6 ust. 1 lit. f RODO. Po zatwierdzeniu publikujemy imię, treść i czas; adres e-mail gościa i identyfikatory konta nigdy nie są publiczne. Przy komentarzu nie zapisujemy adresu IP ani jego skrótu.

Komentarze, w tym adres e-mail gościa, pozostają do usunięcia komentarza przez operatora. Zamknięcie komentarzy lub przeniesienie do spamu albo kosza nie usuwa danych. Można wnieść sprzeciw, zażądać dostępu, sprostowania lub usunięcia danych albo zgłosić komentarz przez dane kontaktowe w tej polityce.

<!-- /section:comments -->
