# Statystyki

Wizyty w witrynie są zliczane bez plików cookie i bez ustalania tożsamości odwiedzających. Mogą Państwo sprawdzić liczbę odwiedzających i odsłon, najczęściej czytane strony, witryny, z których przychodzą czytelnicy, i adresy prowadzące do strony z komunikatem o błędzie 404. Na pasku bocznym pod pozycją **Statystyki** są **Przegląd** i **Ustawienia**.

Dane mogą przeglądać administracja i pracownicy z profilem Redakcja. Ustawienia widzi tylko administracja.

## Zadania

### Jak odczytać wyniki

1. Proszę otworzyć **Statystyki › Przegląd**. Najważniejsze liczby pokazuje też karta **Użycie strony** na pulpicie, a **Otwórz statystyki** prowadzi tutaj.
2. U góry strony proszę wybrać **7 dni**, **30 dni** lub **90 dni**. Wybór dotyczy wszystkiego, co znajduje się poniżej.
3. Aby odczytać wartości z jednego dnia, proszę wskazać go na wykresie, dotknąć go lub użyć klawiszy strzałek. **Tabela** podaje te same dni w liczbach.

Pod każdą liczbą widać, jak zmieniła się w porównaniu z tyloma samymi dniami wcześniej. Porównanie obejmuje tylko pełne dni. Dzisiejszy dzień jeszcze trwa, dlatego na wykresie jest kropkowany. Wyświetlenia stron to linia ciągła z pełnymi punktami, a odwiedzający to linia kreskowana z pierścieniami. Prosta linia kreskowana pokazuje, ile wyświetleń stron przypadało wcześniej średnio na dzień.

Dalej są trzy listy: **Popularne strony**, **Źródła wizyt** i **Nieznalezione strony**. Każda pokazuje pięć pierwszych pozycji. Jeśli jest ich więcej, przycisk obok nagłówka otwiera do dziesięciu. Pojawia się on także wtedy, gdy adres nie mieści się w wierszu, i pokazuje go w całości.

Jeśli adres zawiera adres e-mail, numer telefonu lub osobiste łącze, w tym miejscu widać `:token`. Adresy, które różnią się tylko tą częścią, są zliczane razem w jednym wierszu.

### Jak znaleźć niedziałające łącza

1. Proszę otworzyć **Statystyki › Przegląd**.
2. Na liście **Nieznalezione strony** proszę sprawdzić **Adres** i liczbę **Wyświetlenia** w każdym wierszu.
3. Proszę poprawić prowadzące tam łącze lub utworzyć brakującą stronę (rozdział [Treść](content.md)).

### Jak zmienić okres przechowywania danych (administracja)

1. Proszę otworzyć **Statystyki › Ustawienia**.
2. W polu **Przechowuj dane dzienne przez (dni)** proszę wpisać liczbę dni.
3. Proszę wybrać **Zapisz**.

System okresowo usuwa starsze dane. Za każdy zakończony dzień w każdej tabeli zachowuje 100 pozycji z najwyższymi wynikami. Pozostałe sumuje w pozycji „inne”.

### Jak zdecydować o uwzględnianiu sygnału prywatności (administracja)

1. Proszę otworzyć **Statystyki › Ustawienia**.
2. Domyślnie opcja **Uwzględniaj sygnał prywatności przeglądarki** jest włączona. Statystyki pomijają odwiedzających, których przeglądarki wysyłają sygnał Do Not Track lub Global Privacy Control.
3. Po wyłączeniu tej opcji proszę potwierdzić wybór przyciskiem **Zliczaj ich**. Od tej chwili te osoby będą liczone tak jak pozostali odwiedzający.

## Stany i ich znaczenie

- „Moduł Statystyki jest wyłączony.” Zliczanie nie działa. Administracja może włączyć moduł na stronie **Moduły**.
- Przycisk dłuższego okresu jest blady, dopóki nie pokazałby więcej niż krótszy. 30 dni można wybrać od ósmego zliczonego dnia, a 90 dni od trzydziestego pierwszego. Data jest podana pod wykresem.
- „Statystyki były wyłączone do …, porównanie od …” W czasie przerwy nic nie zliczano, więc wcześniejsze porównanie byłoby błędne. Wróci w podanym dniu.
- „Porównanie z wcześniejszym okresem od …” Witryna jest zliczana zbyt krótko. Porównanie pojawi się w podanym dniu.
- „Nie zliczono jeszcze żadnej wizyty” Zliczanie działa, ale nikt jeszcze nie odwiedził witryny. Pierwsze liczby pojawią się po pierwszej wizycie.
- „Brak zliczeń od …” Na zwykle odwiedzanej witrynie przez co najmniej trzy pełne dni nie było żadnego wyświetlenia. Proszę wybrać **Zobacz stronę** i sprawdzić, czy witryna działa.
- **Nie wczytano** Dane nie dotarły. Proszę wybrać **Spróbuj ponownie**. Zapisane liczby pozostają zachowane. Jeśli błąd się powtarza, proszę podać pomocy technicznej widoczny tam status.

## Błędy i sposoby ich naprawy

- Liczba odwiedzających wydaje się zawyżona. Odwiedzających liczy się osobno dla każdego dnia, a wyniki się sumują, więc osoba, która wróci innego dnia, zostanie policzona ponownie. Liczba jest prawidłowa, po prostu liczy dni, a nie osoby.
- Jeśli wyłączyli Państwo moduł, dane nie zostały usunięte. Po ponownym włączeniu na stronie **Moduły** znów zobaczą Państwo zapisane wyniki. Moduły włącza tylko administracja.
- Jeśli zbyt mocno skrócili Państwo okres przechowywania, przy najbliższym porządkowaniu danych system bezpowrotnie usunie wyniki sprzed nowego terminu. Przed zapisaniem proszę sprawdzić liczbę dni.

## Powiązane ustawienia

Ustawienia widzi tylko administracja. W sekcji **Statystyki › Ustawienia** jest też wzór polityki prywatności z opisem zliczania wizyt. Państwa polityka prywatności musi o tym informować. Potrzebne fragmenty proszę skopiować do własnego tekstu w sekcji **Ustawienia › Informacje prawne i prywatność** (rozdział [Ustawienia](website.md)).

Administracja włącza i wyłącza statystyki na stronie **Moduły**. Kartę z wynikami opisuje rozdział [Pulpit](dashboard.md).

Powrót do [spisu treści podręcznika](README.md).
