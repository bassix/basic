# Newsletter

W tym module znajdą Państwo osoby, które zapisały się na newsletter w formularzu na stronie kontaktowej witryny. Można tu przygotować i wysłać kampanię e-mailową. Otrzymają ją wyłącznie subskrybenci, którzy wcześniej potwierdzili swój adres. Na pasku bocznym pod pozycją **Newsletter** są **Subskrybenci**, **Listy**, **Segmenty**, **Kampanie** i **Ustawienia**.

Pracownicy z profilem Redakcja mogą pisać wiadomości, oglądać podgląd kampanii i wysyłać wiadomości testowe. Wszystko inne należy do administracji, na co wskazują nagłówki.

Po przywróceniu danych wysyłka kampanii jest wstrzymana do czasu, aż administrator witryny dostarczy listę rezygnacji lub wyraźnie zezwoli na wysyłkę.

## Zadania

### Jak znaleźć subskrybenta (administracja)

1. Proszę otworzyć **Newsletter › Subskrybenci**.
2. Proszę wpisać adres w polu **Szukaj według adresu** lub skorzystać z filtrów **Status**, **Język**, **Lista**, **Zapis od** i **Zapis do**.
3. Po otwarciu wiersza zobaczą Państwo sekcje **Szczegóły**, **Listy** i **Historia zgód** dotyczące tej osoby.

Na kafelkach nad listą widać liczbę subskrybentów i **Zapisy w tej godzinie**. Po osiągnięciu godzinnego limitu system odrzuca kolejne zgłoszenia do końca godziny. Komunikat podaje, kiedy znów będzie można się zapisać.

### Jak dodać subskrybenta ręcznie (administracja)

Wcześniej potrzebne: konto nadawcy ma oznaczenie **Połączenie zweryfikowane** ([krok 4 w rozdziale Szybki start](quick-start.md#krok-4-konfiguracja-wysyłki-e-maili)). Przez to konto wychodzi wiadomość z prośbą o potwierdzenie.

1. W sekcji **Newsletter › Subskrybenci** proszę wybrać **Dodaj subskrybenta**.
2. Proszę podać **Adres e-mail** i wybrać **Język** wiadomości potwierdzającej i newslettera.
3. W sekcji **Listy** proszę zaznaczyć listy, do których ma należeć ta osoba.
4. Proszę wybrać **Dodaj subskrybenta**.

Nowy subskrybent dostanie wiadomość z prośbą o potwierdzenie. Dopiero po potwierdzeniu zacznie otrzymywać newsletter. System odrzuci adres już zapisany, usunięty na życzenie lub taki, na który wiadomości stale wracają jako niedoręczone.

### Jak wczytać subskrybentów z pliku (administracja)

1. W sekcji **Newsletter › Subskrybenci** proszę wybrać **Importuj**.
2. Proszę wybrać plik CSV lub przeciągnąć go na pole. Wymagana jest kolumna `email`. Kolumny `name`, `locale`, `list`, `consented_at`, `source` i `evidence` są opcjonalne.
3. W polu **Importuj jako** proszę wybrać **Oczekujący: wyślij wiadomość z potwierdzeniem**. Opcji **Potwierdzony: mam dowód zgody** można użyć tylko wtedy, gdy mogą Państwo udokumentować zgodę. W polu, które się pojawi, proszę opisać dowód.
4. Proszę wybrać **Importuj**.

W podsumowaniu są pozycje **Odczytane wiersze**, **Utworzeni subskrybenci**, **Wiadomości z potwierdzeniem w kolejce** i **Pominięte wiersze**. Przy każdym pominiętym wierszu widać powód. Plik może zawierać najwyżej 50 000 wierszy i zajmować do 5 MB.

Jeśli podczas dodawania lub importowania subskrybentów pojawi się czas oczekiwania, proszę odczekać przed kolejną próbą. Po wysłaniu formularza z nieprawidłowym adresem e-mail lub bez wymaganego potwierdzenia zgody zamiast czasu oczekiwania pojawi się komunikat o błędzie przy polu.

### Jak pobrać dane subskrybentów (administracja)

1. W sekcji **Newsletter › Subskrybenci** proszę ustawić filtry tak, aby na liście pozostały potrzebne osoby. Na telefonie trzeba najpierw wybrać **Filtry**.
2. Proszę wybrać **Eksportuj CSV**.

Aby przekazać jednej osobie kopię jej danych, proszę otworzyć dane subskrybenta i wybrać **Pobierz dane osobowe**. Inne miejsca, w których mogą być dane tej osoby, wymienia rozdział [Dane osobowe: dostęp i usuwanie](personal-data.md).

### Jak zmienić przynależność do list (administracja)

W przypadku jednej osoby proszę otworzyć jej dane, zmienić zaznaczenia przy listach i wybrać **Zapisz listy**.

Aby zmienić listy kilku osób naraz, proszę wykonać następujące czynności.

1. Proszę zaznaczyć wiersze lub wybrać **Zaznacz wszystkie na tej stronie**. Jeśli filtrom odpowiada więcej osób, można zaznaczyć je wszystkie.
2. Proszę wybrać **Dodaj do listy …** lub **Usuń z listy …** i wskazać listę.
3. Przy dodawaniu proszę zaznaczyć pole potwierdzające, że mają Państwo zgodę tych osób. Następnie proszę wybrać **Dodaj do listy** lub **Usuń z listy**.

### Jak tworzyć listy i segmenty (administracja)

Lista grupuje subskrybentów np. według zainteresowań. Listy publiczne widać w formularzu zapisu i w ustawieniach newslettera każdego subskrybenta. Listy prywatne uzupełniają Państwo sami.

1. W sekcji **Newsletter › Listy** proszę wybrać **Nowa lista**.
2. W polu **Klucz** proszę użyć małych liter, cyfr i łączników. Klucz służy do importu i eksportu. W sekcji **Nazwa w każdym języku** proszę podać co najmniej jedną nazwę.
3. Jeśli lista ma być publiczna, proszę zaznaczyć **Udostępnij tę listę w formularzu zapisu i w ustawieniach newslettera subskrybenta**.
4. Proszę wybrać **Zapisz listę**.

Segment to zapisany filtr, który wybiera potwierdzonych subskrybentów według listy, języka, źródła i dat zapisu. W sekcji **Newsletter › Segmenty** proszę wybrać **Nowy segment**, ustawić filtr i wybrać **Zapisz segment**.

### Jak przygotować kampanię

1. W sekcji **Newsletter › Kampanie** proszę wybrać **Nowa kampania**.
2. Proszę wypełnić pole **Nazwa kampanii**. Nazwę widzi tylko zespół.
3. W sekcji **Języki** proszę wybrać język i uzupełnić pola **Temat**, **Tekst podglądu w skrzynce odbiorczej** (opcjonalnie) i **Wiadomość**. Tekst w języku domyślnym jest obowiązkowy. Zastępuje brakujące tłumaczenia.
4. Proszę wybrać **Zapisz**. Opcja **Podgląd** pokazuje wiadomość na telefonie lub komputerze, w jasnej lub ciemnej wersji, z imieniem lub bez niego.

Pod polem **Wiadomość** znajdą Państwo wskazówki dotyczące formatowania. Zapis `{{name}}` wstawia zapisane imię. Przy zapisie `{{name|drogi Czytelniku}}` w razie braku imienia pojawi się zwrot „drogi Czytelniku”. Obrazy można dodawać wyłącznie z biblioteki mediów przyciskiem **Wstaw obraz**. Najpierw trzeba je tam udostępnić (rozdział [Media](media.md)).

### Jak wysłać wiadomość testową

1. Proszę zapisać kampanię.
2. Proszę wybrać **Wyślij test**, zaznaczyć do pięciu adresów wewnętrznych i ponownie wybrać **Wyślij test**.

Testy trafiają wyłącznie do odbiorców wewnętrznych wskazanych w danych właściciela strony. Nigdy nie trafiają do subskrybentów. Jeśli nie ma adresów, okno o tym informuje. Administracja zobaczy tam opcję **Otwórz sekcję Właściciel strony**. Osoby z profilem Redakcja proszą administrację o wpisanie adresu. Przed wysyłką kampanii trzeba przetestować zapisaną wersję tekstu.

### Jak wysłać kampanię lub zaplanować wysyłkę (administracja)

Wcześniej potrzebne: co najmniej jeden subskrybent ma stan **Potwierdzony**. Konto nadawcy ma oznaczenie **Połączenie zweryfikowane** ([krok 4 w rozdziale Szybki start](quick-start.md#krok-4-konfiguracja-wysyłki-e-maili)), a w sekcji **Odbiorcy wewnętrzni** jest adres do testu ([krok 3](quick-start.md#krok-3-nazwa-witryny-i-właściciel-strony)).

1. W sekcji **Odbiorcy** proszę zaznaczyć listy adresatów. Aby wysłać kampanię do wszystkich potwierdzonych subskrybentów, proszę nie zaznaczać żadnej listy. Można też użyć opcji **Zawęź segmentem**. Proszę zapisać zmiany.
2. Proszę wybrać **Wyślij lub zaplanuj**.
3. W polu **Kiedy** proszę wybrać **Teraz** lub **Później**. Przy późniejszej wysyłce proszę podać datę i godzinę w strefie czasowej witryny.
4. Proszę sprawdzić liczbę odbiorców i przewidywany czas wysyłki, a następnie potwierdzić przyciskiem **Wyślij do … subskrybentów**.

Do wysyłki trafi tekst z chwili jej zaplanowania. Kto wypisze się przed wysłaniem swojej wiadomości, już jej nie dostanie.

### Jak wstrzymać, wznowić lub odwołać wysyłkę (administracja)

W trakcie wysyłki można wybrać **Wstrzymaj**. Przycisk **Wznów** uruchamia wysyłkę od miejsca przerwania, więc nikt nie otrzyma wiadomości dwukrotnie. Opcja **Anuluj kampanię** zatrzymuje wszystkie oczekujące wiadomości. Wysłanych nie można wycofać.

### Jak sprawdzić nieudane wysyłki (administracja)

W kampanii wysłanej lub w trakcie wysyłki proszę wybrać **Pokaż odbiorców** lub **Pokaż nieudane**. Tam można użyć opcji **Ponów nieudane wiadomości tej kampanii**.

## Stany i ich znaczenie

Stany subskrybentów

- **Oczekuje** – osoba zapisała się, ale jeszcze nie potwierdziła adresu. Nie otrzymuje kampanii.
- **Potwierdzony** – otrzymuje kampanie.
- **Wypisany** – osoba zrezygnowała z newslettera. Tylko ona sama może ponownie zapisać się w witrynie.
- **Niedostarczalny** – wystąpił trwały błąd doręczenia na ten adres.
- **Zablokowany** – zablokowali Państwo adres. Newsletter już nigdy na niego nie trafi, nawet po ponownym zapisie.
- **Kosz** – po przeniesieniu do kosza ustaje wysyłka newslettera i przestaje działać łącze potwierdzające.

Stany kampanii

- **Szkic** – trwa przygotowanie kampanii. Zapisanie zaplanowanej kampanii przywraca ten stan.
- **Zaplanowana** – czeka na termin wysyłki.
- **Wysyłanie** – wiadomości są właśnie wysyłane.
- **Wstrzymana** – trwa przerwa. Uwaga przy kampanii podaje powód, np. wstrzymanie wysyłki w sekcji **E-mail › Ustawienia** lub zbyt wiele zwrotów.
- **Wysłana** i **Anulowana** – kampania zakończona. Nie można jej już zmienić, ale można utworzyć kopię za pomocą **Duplikuj**.
- **Częściowo wysłana** – części wiadomości nie udało się wysłać.

„Wysłana” oznacza, że serwer pocztowy przyjął wiadomość. Nie potwierdza to, że trafiła do skrzynki odbiorcy.

## Błędy i sposoby ich naprawy

- Jeśli subskrybent omyłkowo trafił do kosza, w widoku **Kosz** proszę zaznaczyć tę osobę i wybrać **Przywróć**. Wróci poprzedni stan.
- Aby trwale usunąć dane osoby, proszę najpierw przenieść ją do kosza i tam wybrać **Usuń trwale**. Pozostanie jedynie wartość kontrolna adresu, która zapobiega przypadkowemu dodaniu tej osoby przy imporcie. Tej operacji nie da się cofnąć. Pozostałe miejsca wymienia rozdział [Dane osobowe: dostęp i usuwanie](personal-data.md).
- Zapisanie zmian w zaplanowanej kampanii odwołuje termin wysyłki. Proszę ponowić test i jeszcze raz zaplanować wysyłkę.
- Jeśli kampania trafiła do niewłaściwych list, proszę ją natychmiast wstrzymać lub anulować. Wysłanych wiadomości nie można wycofać.
- Po usunięciu listy subskrypcje pozostają, ale nie można odtworzyć przynależności do tej listy. Nie da się usunąć listy używanej w szkicu kampanii, kampanii zaplanowanej lub w trakcie wysyłki.

## Powiązane ustawienia

Ustawienia widzi tylko administracja. W sekcji **Newsletter › Ustawienia** można sprawdzić gotowość do wysyłki i widoczność formularza zapisu w witrynie. Formularz jest ukryty, gdy moduł jest wyłączony, brakuje gotowego konta nadawcy lub publicznej listy, wysyłka jest wstrzymana albo działa blokada z powodu zwrotów.

Wysyłka zależy od weryfikacji konta nadawcy i stanu doręczeń w module [E-mail](email.md). Wewnętrzne adresy testowe są w danych właściciela strony (rozdział [Ustawienia](website.md)). Jedno i drugie może zmienić tylko administracja. Ona też włącza i wyłącza newsletter na stronie **Moduły**. Wyłączenie niczego nie usuwa.

Powrót do [spisu treści podręcznika](README.md).
