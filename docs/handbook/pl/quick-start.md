# Szybki start

Ten rozdział prowadzi od pierwszego logowania do pierwszej opublikowanej strony. Jest przeznaczony dla osoby, która konfiguruje witrynę. Potrzebne jest do tego konto z profilem **Administracja**.

Proszę wykonać dziesięć kroków po kolei. Przy każdym podajemy cel, miejsce w panelu administracyjnym, wynik i rozdział ze szczegółami.

W krokach występują trzy role: właściciel strony, administracja i pomoc techniczna. Wyjaśnia je sekcja [Kto co robi](README.md#kto-co-robi). Kroki 3, 4, 8 i 10 wymagają udziału administracji. Przypominamy o tym przy każdym z nich.

Proszę przygotować:

- Adres panelu administracyjnego: adres Państwa witryny z dopiskiem `/admin/` na końcu.
- Dane do logowania: zaproszenie otrzymane e-mailem albo adres e-mail i hasło od pomocy technicznej.
- Dane właściciela strony do stopki i noty prawnej: nazwę, formę prawną, adres, numer telefonu i adres e-mail.
- Dane dostępowe skrzynki pocztowej, z której witryna wysyła wiadomości: serwer, port, nazwę użytkownika i hasło. Otrzymają je Państwo od dostawcy poczty.
- Obraz w formacie JPEG, PNG lub WebP oraz tekst pierwszej strony.

## Zadania

### Krok 1. Logowanie

Cel: są Państwo zalogowani, panel administracyjny wyświetla się w Państwa języku, a hasło znają tylko Państwo.

Gdzie: strona logowania panelu administracyjnego.

1. Jeśli dostali Państwo zaproszenie e-mailem, proszę otworzyć zawarte w nim łącze. Na stronie **Przyjmij zaproszenie** proszę wpisać hasło w polu **Nowe hasło** i wybrać **Ustaw hasło**. Otworzy się strona **Zaloguj się**.
2. Bez zaproszenia proszę otworzyć adres panelu administracyjnego. Tak też trafią Państwo na stronę **Zaloguj się**.
3. Proszę wypełnić pola **Adres e-mail** i **Hasło**, a następnie wybrać **Zaloguj się**.
4. Jeśli panel wyświetla się w innym języku, proszę wybrać swój awatar w prawym górnym rogu, potem **Język** i swój język.
5. Jeśli hasło podała Państwu inna osoba, proszę je teraz zmienić. W tym celu proszę wybrać awatar, a potem **Mój profil**. Następnie proszę wybrać **Zmień hasło**, wypełnić pola **Obecne hasło** i **Nowe hasło** i jeszcze raz wybrać **Zmień hasło**. Po zmianie hasła nadal widzą Państwo stronę **Mój profil**. Proszę wybrać **Pulpit** na pasku bocznym.

Wynik: widzą Państwo stronę **Pulpit**.

Łącze w zaproszeniu jest ważne przez 48 godzin. Więcej: [Logowanie](README.md#logowanie) i [Jak zmienić własne dane](accounts.md#jak-zmienić-własne-dane).

### Krok 2. Poznanie panelu

Cel: wiedzą Państwo, gdzie szukać poszczególnych części panelu, pomocy i swojej witryny.

Gdzie: **Pulpit**.

1. Proszę spojrzeć na pasek boczny po lewej. W górnej części są pozycje do codziennej pracy, m.in. **Treść**, **Media** i **Kontakt**. Pod linią znajdą Państwo **E-mail**, **Użytkownicy**, **Ustawienia** i **Moduły**.
2. Obok tytułu strony proszę wybrać **Pomoc**. Podręcznik otworzy się na rozdziale dotyczącym bieżącej strony.
3. Na górnym pasku proszę wybrać **Zobacz stronę**. Publiczna witryna otworzy się w nowej karcie.
4. Proszę wybrać pole wyszukiwania **Szukaj lub przejdź do…** albo nacisnąć Ctrl K (na Macu ⌘K). Wyszukiwarka znajduje strony panelu, ustawienia i treści.

Wynik: do każdej części panelu docierają Państwo przez pasek boczny lub wyszukiwarkę.

Więcej: [Jak poruszać się po panelu administracyjnym](help.md#jak-poruszać-się-po-panelu-administracyjnym).

### Krok 3. Nazwa witryny i właściciel strony

Cel: nazwa witryny jest poprawna, w stopce i nocie prawnej widać dane właściciela strony, a zapytania kontaktowe trafiają do właściwej skrzynki.

Gdzie: **Ustawienia › Witryna**. Tę stronę może otworzyć tylko administracja.

1. W sekcji **Strona** proszę wpisać nazwę w polu **Nazwa strony**. Proszę sprawdzić **Język domyślny** i **Aktywne języki**. W tej samej sekcji proszę wybrać **Zapisz**. Dopóki nic nie zostało zmienione, przycisku **Zapisz** nie da się wybrać i nie ma czego zapisywać.
2. Proszę przewinąć stronę do sekcji **Właściciel strony** i wypełnić części **Firma**, **Osoby i role**, **Adres** i **Kontakty publiczne**.
3. W części **Odbiorcy wewnętrzni** proszę wpisać po jednym adresie w polach **Odbiorcy zapytań kontaktowych** i **Odbiorcy komunikatów systemowych**. Kolejne adresy dodaje przycisk **Dodaj adres**.
4. W części **Dane prawne** proszę wypełnić to, co dotyczy właściciela strony, np. **Numer rejestrowy** lub **Numer VAT**.
5. Proszę sprawdzić **Podgląd**. Widać w nim stopkę i notę prawną z wpisanymi danymi.
6. Na końcu formularza proszę wybrać **Zapisz**.

Wynik: stopka i nota prawna witryny zawierają te dane. Adresy wewnętrzne nigdy się tam nie pojawiają.

Więcej: [Jak podać dane właściciela strony](website.md#jak-podać-dane-właściciela-strony).

### Krok 4. Konfiguracja wysyłki e-maili

Cel: witryna wysyła e-maile, w tym zaproszenia, odpowiedzi na zapytania kontaktowe i powiadomienia.

Gdzie: **E-mail › Ustawienia**. Tę stronę może otworzyć tylko administracja.

1. W sekcji **Konto nadawcy**, w części **Tożsamość konta**, proszę wypełnić pola **Nazwa konta** i **Nazwa nadawcy**. Nazwę nadawcy widzą odbiorcy.
2. W części **Poczta wychodząca (SMTP)** proszę wpisać dane od dostawcy poczty: **Host serwera**, **Port**, **Zabezpieczenie połączenia**, **Nazwa użytkownika** i **Nowe hasło**.
3. Na końcu każdej zmienionej sekcji proszę wybrać **Zapisz**.
4. W części **Weryfikacja SMTP** proszę wybrać **Zweryfikuj i aktywuj SMTP**.
5. W części **Wyślij wiadomość testową** proszę wskazać w polu **E-mail odbiorcy** adres z kroku 3 i wybrać **Wyślij test**.
6. Proszę otworzyć **E-mail › Skrzynka nadawcza**. Wiadomość testowa jest na karcie **Wysłane**.

Wynik: pojawia się komunikat „Weryfikacja SMTP powiodła się, a konto zostało wybrane.” Wiadomość testowa jest w Państwa skrzynce pocztowej.

Jeśli w sekcji widać już oznaczenie **Połączenie zweryfikowane**, konto jest skonfigurowane. Wystarczy wtedy wysłać wiadomość testową. Więcej: [Jak skonfigurować konto nadawcy](email.md#jak-skonfigurować-konto-nadawcy).

### Krok 5. Sprawdzenie noty prawnej i polityki prywatności

Cel: teksty prawne witryny są poprawne, zanim zobaczą ją odwiedzający.

Gdzie: **Ustawienia › Informacje prawne i prywatność**.

1. W sekcji **Teksty prawne** proszę sprawdzić, jaki stan mają **Nota prawna** i **Polityka prywatności** w każdym języku. Stan **Tekst startowy** oznacza, że witryna pokazuje tekst dostarczony razem z nią, uzupełniony danymi z kroku 3.
2. Proszę wybrać tekst prawny w jednym języku i go przeczytać.
3. Jeśli coś się nie zgadza, proszę poprawić pola **Tytuł** i **Tekst (Markdown)**. Następnie proszę w każdym przypadku wybrać **Zapisz szkic**, także wtedy, gdy tekst pozostaje bez zmian. Tekst dostarczony razem z witryną nie jest jeszcze szkicem. Bez szkicu nie ma podglądu i przycisku **Opublikuj** nie da się wybrać.
4. Proszę wybrać **Pokaż podgląd** i sprawdzić szkic.
5. Proszę wybrać **Opublikuj** i potwierdzić przyciskiem **Opublikuj**.
6. Proszę powtórzyć te czynności dla każdego języka witryny.

Wynik: w sekcji **Teksty prawne** przy nocie prawnej i polityce prywatności w każdym języku witryny widnieje **Opublikowano** wraz z datą.

Teksty dostarczone z witryną to wzory. Przed uruchomieniem witryny proszę zlecić ich sprawdzenie prawnikowi. Więcej: [Jak zmienić i opublikować tekst prawny](website.md#jak-zmienić-i-opublikować-tekst-prawny).

### Krok 6. Przesłanie i opisanie obrazu

Cel: obraz jest w bibliotece mediów i ma opis.

Gdzie: **Media**.

1. Proszę wybrać **Prześlij pliki** lub przeciągnąć plik na wyznaczone pole.
2. Proszę poczekać, aż na liście **Przesłane** pojawi się stan **Gotowy**.
3. Przy obrazie proszę wybrać **Pokaż szczegóły**.
4. Proszę wybrać **Język** i wypełnić pola **Tytuł** i **Tekst alternatywny**. Tekst alternatywny mówi, co przedstawia obraz. Jest odczytywany osobom, które nie widzą obrazu.
5. Proszę wybrać **Zapisz**.

Wynik: obraz ma oznaczenie **Nieudostępniony**. Odwiedzający jeszcze go nie widzą. Udostępnią go Państwo w kroku 8 razem ze stroną.

Więcej: [Jak przesłać pliki](media.md#jak-przesłać-pliki) i [Jak opisać obraz](media.md#jak-opisać-obraz).

### Krok 7. Pierwsza strona

Cel: strona jest zapisana z tekstem i obrazem.

Gdzie: **Treść › Strony**.

1. Proszę wybrać **Nowy**. W oknie **Wybierz typ treści** proszę wybrać **Utwórz stronę**.
2. Proszę wybrać kartę języka, w którym Państwo piszą, i wypełnić pola **Tytuł**, **Identyfikator URL** i **Krótki opis**.
3. W sekcji **Bloki** proszę wybrać w polu **Typ bloku** pozycję **Tekst**, a następnie **Dodaj blok**. Tekst proszę wpisać w polu **Tekst**.
4. W polu **Typ bloku** proszę wybrać **Obraz**, a następnie **Dodaj blok**. Potem proszę wybrać **Wybierz z biblioteki mediów** i wstawić obraz z kroku 6 przyciskiem **Użyj obrazu**.
5. Proszę wybrać **Zapisz**.
6. Proszę sprawdzić bloki za pomocą opcji **Podgląd**. Opcja **Wróć do edycji** prowadzi z powrotem do formularza.

Wynik: strona ma stan **Szkic**. Odwiedzający jeszcze jej nie widzą.

Więcej: [Jak utworzyć stronę](content.md#jak-utworzyć-stronę).

### Krok 8. Umieszczenie strony w strukturze i publikacja

Cel: strona ma adres i jest publiczna.

Gdzie: otwarta strona w sekcji **Treść › Strony**. Umieścić stronę w strukturze może tylko administracja. Publikować mogą także osoby z profilem **Redakcja**.

1. W sekcji **Gdzie to się pojawia?** proszę wybrać **+ Umieść w strukturze…**.
2. W polu **Obszar menu** proszę wskazać menu, do którego strona ma należeć, np. nawigację główną. Proszę ustawić pola **Wpis nadrzędny** i **Pozycja**.
3. Proszę sprawdzić **Podgląd adresu** i wybrać **Umieść**.
4. U góry strony proszę wybrać **Opublikuj**.
5. Jeśli okno wymienia Państwa obraz, proszę wybrać **Opublikuj z 1 obrazem**. Obraz zostanie wtedy udostępniony. Jeśli okno nie wymienia żadnego obrazu, proszę wybrać **Potwierdź**.

Wynik: strona ma stan **Opublikowano**. Jest w wybranym menu, a odwiedzający otwierają ją pod adresem z podglądu adresu.

Więcej: [Jak dodać stronę do menu (administracja)](content.md#jak-dodać-stronę-do-menu-administracja) i [Jak opublikować stronę](content.md#jak-opublikować-stronę).

### Krok 9. Sprawdzenie witryny i formularza kontaktowego

Cel: widzieli Państwo to, co widzą odwiedzający. Zapytanie dociera do Państwa, a odpowiedź do nadawcy.

Gdzie: **Zobacz stronę**, a potem **Kontakt › Zapytania kontaktowe**. Oprócz administracji na zapytania mogą odpowiadać osoby z profilem **Obsługa kontaktu**.

1. Na górnym pasku proszę wybrać **Zobacz stronę**. Proszę otworzyć nową stronę i sprawdzić tekst, obraz, stopkę i notę prawną.
2. Proszę otworzyć formularz kontaktowy witryny i wysłać próbne zapytanie, podając własny adres e-mail.
3. Proszę wrócić do panelu administracyjnego. Na pasku bocznym liczba przy pozycji **Zapytania kontaktowe** pokazuje, ile jest nowych zapytań. Odbiorcy z kroku 3 dostają też e-mail.
4. Proszę otworzyć **Kontakt › Zapytania kontaktowe**, a potem zapytanie. Odpowiedź proszę wpisać w polu **Odpowiedź** i wybrać **Wyślij i oznacz jako załatwione**.
5. Proszę zajrzeć do skrzynki pocztowej podanego adresu: odpowiedź już tam jest.

Wynik: strona, formularz kontaktowy i poczta działają razem.

Więcej: [Jak przeczytać zapytanie i odpowiedzieć](contact.md#jak-przeczytać-zapytanie-i-odpowiedzieć).

### Krok 10. Zaproszenie współpracownika

Cel: druga osoba może się zalogować i przejąć swoje zadania.

Gdzie: **Użytkownicy**. Tę stronę może otworzyć tylko administracja.

1. Proszę wybrać **Zaproś pracownika**.
2. Proszę wypełnić pole **Adres e-mail**. Pole **Nazwa wyświetlana (opcjonalnie)** można uzupełnić według uznania.
3. W polu **Język** proszę wybrać język zaproszenia i panelu dla tej osoby.
4. W sekcji **Profile** proszę zaznaczyć co najmniej jeden profil. Osoba z profilem **Redakcja** pracuje nad stronami, wpisami i mediami. Osoba z profilem **Obsługa kontaktu** odpowiada na zapytania kontaktowe. Osoba z profilem **Administracja** może wszystko.
5. Proszę wybrać **Wyślij zaproszenie**.

Wynik: konto jest na liście ze stanem **Oczekuje**. Zaproszona osoba dostaje łącze i w ciągu 48 godzin ustawia za jego pomocą hasło.

Więcej: [Jak zaprosić pracownika](accounts.md#jak-zaprosić-pracownika).

## Stany i ich znaczenie

W dziesięciu krokach pojawiają się następujące stany.

| Stan | Gdzie | Znaczenie |
| --- | --- | --- |
| **Połączenie zweryfikowane** | **E-mail › Ustawienia** | Witryna łączy się z serwerem Państwa dostawcy poczty. |
| **Tekst startowy** | **Teksty prawne** | Witryna pokazuje tekst dostarczony razem z nią. Własny tekst nie jest jeszcze opublikowany. |
| **Nieudostępniony** | **Media** | Obraz jest chroniony. Witryna go nie pokazuje. |
| **Szkic** | **Treść › Strony** | Strona jest zapisana i niepubliczna. |
| **Nieumieszczone** | **Treść › Strony** | Strona nie ma jeszcze miejsca w strukturze, więc nie ma też adresu. |
| **Opublikowano** | **Treść › Strony** | Odwiedzający widzą stronę. |
| **Oczekuje** | **Użytkownicy** | Osoba jest zaproszona i nie ustawiła jeszcze hasła. |

## Błędy i sposoby ich naprawy

- Łącze w zaproszeniu wygasło. Proszę poprosić osobę, która Państwa zaprosiła, o nowe zaproszenie.
- Na pasku bocznym brakuje części panelu, o której mowa w tym rozdziale. Państwa konto nie ma profilu **Administracja** albo moduł jest wyłączony na stronie **Moduły**.
- Przycisku **Zweryfikuj i aktywuj SMTP** nie można wybrać. Proszę najpierw zapisać zmiany.
- W polu **E-mail odbiorcy** nie ma żadnego adresu do wyboru. Proszę wpisać adres w części **Odbiorcy wewnętrzni**, tak jak w kroku 3.
- Na stronie brakuje opcji **+ Umieść w strukturze…**. Widzi ją tylko administracja.
- Strona jest opublikowana, ale nie otwiera się pod żadnym adresem. Ma stan **Nieumieszczone**. Proszę wykonać pierwsze trzy punkty kroku 8.
- W witrynie brakuje obrazu. W sekcji **Media** proszę wybrać przy nim **Pokaż szczegóły**, a następnie **Udostępnij podgląd**.
- Strona została opublikowana za wcześnie. Proszę wybrać na niej **Wycofaj publikację**. Strona znów będzie szkicem.

## Powiązane ustawienia

Po dziesięciu krokach mogą Państwo zająć się kolejnymi sprawami:

- Kolory i krój pisma witryny ustawia się w sekcji **Ustawienia › Wygląd**. Zob. [Jak ustawić kolory i krój pisma](website.md#jak-ustawić-kolory-i-krój-pisma).
- Kolejne strony, kolejne wersje językowe strony i menu opisuje rozdział [Treść](content.md).
- Wpisy z datą, kategoriami i tagami opisuje rozdział [Blog](blog.md).
- Subskrybentów i kampanie opisuje rozdział [Newsletter](newsletter.md).
- Z których modułów korzysta witryna, pokazuje sekcja [Moduły](README.md#moduły).

Zadania z codziennej pracy opisuje rozdział [Częste zadania](use-cases.md). Powrót do [strony głównej podręcznika](README.md).
