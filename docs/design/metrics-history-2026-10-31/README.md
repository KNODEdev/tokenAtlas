# Pojemność za cenę, szybkość i zmiany w czasie

Status: plan przyjęty do realizacji, 2026-10-31. Implementacja na osobnych gałęziach;
zakres, uruchomienie i weryfikacja: [implementation.md](implementation.md).
Zlecenie: te same trzy najważniejsze statystyki w aplikacji i na stronie,
z zachowaniem historii pozwalającej później sprawdzić opublikowane wyniki.

Plan zapisano na `codex/onboarding-preview`, po implementacji onboardingu
`24c2d0f`. Rozpoznanie: aktywna aplikacja `main` / `d3e8a3b`, strona
`tokenAtlas-landing` / `4609695`. Zachowujemy równoległe lokalne zmiany.
Dokument nie uruchamia zbierania danych, publikacji, migracji ani wdrożenia.

## 1. Wynik dla użytkownika

| Temat | Pierwsza odpowiedź | Po rozwinięciu |
|---|---|---|
| Pojemność za cenę | Ile szacowanej pojemności API przypada na cenę planu? | Okna źródłowe, rozrzut, cena obowiązująca wtedy, metoda i wykluczenia. |
| Szybkość | Jakie tempo odpowiedzi i czas do pierwszego tokenu zaobserwowano? | Model, tryb, próbka, pokrycie pomiarami, mediana/P90 czasu startu. |
| Zmiany w czasie | Jak zmieniły się porównywalne wyniki względem poprzedniego okresu? | Oś historii, daty zmian warunków, archiwalne raporty i późniejsze korekty. |

Aplikacja pokazuje dane wybranego konta lub jawnie wybranej grupy. Strona pokazuje
wyłącznie zatwierdzony publiczny zestaw anonimowych agregatów. Początkowo to
pomiary autora, z taką etykietą i liczbą kont; nie reprezentatywna próba rynku.
Udostępnianie danych innych użytkowników wymaga osobnego, dobrowolnego mechanizmu
i pozostaje poza pierwszym wydaniem.

## 2. Co już jest, co trzeba dobudować

| Obszar | Istniejąca podstawa | Zmiana potrzebna do realizacji |
|---|---|---|
| Pojemność | `capacity-cycles`, zapisane okna i cykle rozliczeniowe; eksport `export-howto-snapshot.ts` z medianami 30/60/90 dni, ceną i wskaźnikiem per-dollar. | Jeden kontrakt wyniku dla aplikacji i eksportu; jawna historyczna podstawa ceny oraz reguły porównywalności. |
| Szybkość | `model-speed-read.ts`, wspólne sumy czasów i wyjścia, `first-token-read.ts`, dokładne histogramy i `firstTokenSummary`. | Ogólny eksport wielu dostawców wraz z TTFT i jakością; obecny eksport Tibo jest związany z konkretnym porównaniem i nie publikuje TTFT. |
| Trendy | `howto-capacity.ts`: historia, zmiany planu/promocji, wykrywanie przesunięcia poziomu. | Ta sama definicja okresów i zmian dla trzech statystyk; niezależne porównanie każdej metryki. |
| Strona | `/capacity/`, how-to, demonstracje na stronie głównej i ekran szybkości z publicznych JSON. | Wspólne wydanie raportu, trzy krótkie odczyty, historia wydań i szczegóły szybkości. |
| Archiwum publikacji | Eksporty mają wersję formatu i `generatedAt`; wskazany plik jest atomowo zastępowany. | Trwałe, niezmienne wydania, rejestr korekt i potwierdzeń publikacji. Historia obserwacji w JSON nie zastępuje historii tego, co pokazaliśmy publicznie. |

Nowy eksport korzysta z aktualnej kanonicznej projekcji szybkości, nie ze starszej
pomocniczej ścieżki `readModelSpeed` ani z eksportu przygotowanego tylko dla Codex.
Obecne dokumenty News i how-to zachowują kontrakt v1 podczas przejścia.

## 3. Uzgodniona podstawa architektury

Obowiązują [złote zasady](../../golden-rules.md),
[kontrakt dostawców](../../provider-contract.md) i
[Paper atlas](../paper-atlas.md).

```text
Archiwum i odczyty → istniejący producent wspólnych wyników
                                  ↓
                 wersjonowany raport trzech metryk
                     ↙                      ↘
           API i ekrany aplikacji       eksport zatwierdzonych pól
                                              ↓
                                  niezmienne publiczne wydanie
                                              ↓
                                statyczna strona i jej archiwum
```

- Aplikacja jest właścicielem definicji, obliczeń i przygotowanych wyników.
  Strona formatuje gotowe liczby; nie łączy się z bazą, serwerem aplikacji,
  oryginałami dostawców ani prywatną konfiguracją.
- Brakujące raporty przygotowuje istniejący system zadań w tle. Odczyt ekranu,
  archiwum lub eksportu nie uruchamia skanowania źródeł ani odbudowy historii.
- Wspólny kontrakt obejmuje również liczebność próby, wykluczenia, jakość,
  zakres czasu i podstawę porównania. Równość liczb bez równości zakresu nie wystarcza.
- Audyt przechowuje zamrożony dowód konkretnego wydania; nie staje się drugim
  rejestrem obliczającym bieżące wyniki. Bez kopii całej bazy na każde wydanie.
- Przygotowanie raportów podlega zgodom i pauzie pracy w tle. Lokalny zapis
  historii nie oznacza zgody na wysyłanie danych na stronę.

## 4. Definicje metryk w pierwszym wydaniu

### 4.1. Pojemność za cenę abonamentu

Wynik główny: **szacowana pojemność w ekwiwalencie API na 1 USD ceny planu**.
Dla wspieranego tygodniowego licznika wykorzystujemy obecny wariant:

```text
pojemność okna = wycenione użycie w zgodnym przedziale / przyrost licznika w pp × 100
pojemność miesiąca = mediana kwalifikowanych okien tygodniowych × (30,4375 / 7)
pojemność za cenę = pojemność miesiąca / datowana miesięczna cena planu w USD
```

To definicja wspólnego istniejącego wyliczenia, a nie polecenie dodania kolejnego
kalkulatora w UI lub eksporcie. Współczynnik miesiąca i założenie tygodniowych
resetów muszą być zapisane w metodzie. Automatyczne lub bankowane dodatkowe
resety pokazujemy w szczegółach faktycznego cyklu rozliczeniowego, osobno od
tego znormalizowanego szacunku.

Reguły:

- Podstawą są zakończone, niezdublowane okna tej samej wersji planu i licznika,
  z co najmniej 10 pp zgodnego pomiaru, według obecnych reguł kwalifikacji.
  Otwarty cykl można obejrzeć jako wstępny, lecz nie zasila gotowego porównania.
- Pierwszy publiczny odczyt zbiorczy wymaga co najmniej trzech kwalifikowanych
  okien w 30 dniach. Mniejsza próba pozostaje dostępna w szczegółach jako wstępna.
  To próg produktu, nie deklaracja statystycznej istotności.
- Mediana jest liczona z okien, z jawnym `n` okien i kont. Nie sumujemy procentów
  różnych kont i nie traktujemy wielu okien jednej osoby jako wielu użytkowników.
- Znane promocje, fragmenty zmiany planu, niepewne granice i niezgodna podstawa
  licznika zachowują przyczynę wykluczenia. Nieznane warunki promocji są oznaczone;
  brak oznaczonej promocji nie dowodzi braku promocji.
- Cena ma datę obowiązywania, walutę, źródło i podstawę przeliczenia. Zmiana ceny
  dzieli serię lub powoduje oddzielne wyniki dla okresów cenowych. Dzisiejsza cena
  nie przelicza po cichu dawnych punktów. Brak ceny, plan darmowy i cena zerowa
  nie tworzą nieskończonego wskaźnika.
- Cena katalogowa lub zadeklarowana nie jest dowodem płatności. Wynik nie jest
  oszczędnością, zwrotem z inwestycji ani miarą jakości wykonanej pracy.
- Dane częściowe zachowują `≥`/dolną granicę; porównanie dwóch dolnych granic
  nie uzasadnia dokładnej procentowej poprawy. Brak pozostaje `null` z powodem.
- Innej długości okien nie przeliczamy przez założenie ciągłej pracy 24/7.
  Brak kanonicznej wspólnej podstawy oznacza brak porównywalnego wskaźnika.

### 4.2. Szybkość

Dwa osobne odczyty pod jednym tematem:

1. **Tempo długich odpowiedzi, tok/s**: suma wyjściowych tokenów / suma zmierzonych
   czasów odpowiednich wywołań. Wykorzystujemy istniejący próg `LONG_CALL_OUT`
   i znaczenie czasu dostawcy; nie uśredniamy prędkości pojedynczych wywołań.
2. **Czas do pierwszego tokenu, sekundy**: mediana i P90 po połączeniu dokładnych
   histogramów zweryfikowanych tur; nigdy średnia z dziennych median/P90.

TTFT ma odrębną populację i pokrycie niż tempo odpowiedzi. Obecnie potwierdzona
semantyka źródła dotyczy Codex: czas zgłoszony przez klienta dla tury, mogący
uwzględniać reasoning; nie jest gwarancją czasu do pierwszego widocznego słowa.
Pozostali dostawcy pokazują brak pomiaru, dopóki adapter nie potwierdzi źródła.
Zerowy, poprawnie zgłoszony czas jest wynikiem; brak czasu nie staje się zerem.

Domyślny zakres to siedem pełnych dni UTC, porównywanych z poprzednimi siedmioma.
W szczegółach 30/90 dni i przedział własny. Minimalny próg odczytu porównawczego:
30 długich zmierzonych wywołań oraz 80% pokrycia czasami wywołań w każdym okresie;
dla TTFT osobno 30 zmierzonych tur i 80% pokrycia kwalifikowanych tur.
Progi są wersjonowaną regułą ekspozycji w MVP, nie oceną reprezentatywności.

Kohorta zachowuje dostawcę, dokładny identyfikator modelu, tryb szybkości, effort,
plan/rodzaj finansowania oraz semantykę czasu, jeśli są dostępne. Nieznane wartości
pozostają osobną kategorią. Zmiana składu kont lub warunków jest widoczna.
Średnia z całej grupy wywołań oznacza wynik ważony czasem, nie typowego użytkownika.
Tokeny różnych tokenizerów i odmienne obciążenia ograniczają porównania modeli;
nie tworzymy ogólnego rankingu jakości modeli na podstawie tok/s.

### 4.3. Zmiany w czasie

- Pojemność: ostatnie 30 pełnych dni wobec poprzednich 30; historia okien oraz
  miesięcy. Szybkość: 7 wobec 7 dni, z możliwością przełączenia na 30 wobec 30.
- Przedziały są półotwarte `[from, until)`, wyznaczane od zapisanego końca raportu
  w UTC. UI może prezentować lokalną datę, lecz nie zmienia zbioru pomiarów.
- Zmiana liczbowa: `(now / before - 1) × 100`, wyłącznie przy dodatniej podstawie
  i porównywalnych, wystarczających wynikach. Podstawa zerowa, brak lub granica
  daje opis powodu zamiast dzielenia przez zero albo pozornej precyzji.
- Wzrost pojemności i tempa oraz spadek czasu oczekiwania mają odmienny kierunek
  interpretacji. Nie łączymy ich w jeden wynik punktowy.
- Zmiana modelu, trybu, ceny, metody, promocji, licznika lub składu próby jest
  adnotacją na osi. Wynik opisowy może pozostać widoczny, ale komunikat o poprawie
  lub pogorszeniu wymaga zgodnego kontekstu. Nie przypisujemy przyczyny dostawcy.
- Utrzymujemy obecny detektor przesunięć pojemności (15%, co najmniej dwa cykle
  z każdej strony) jako jawnie nazwany sygnał eksploracyjny w szczegółach.
  Nie zastępuje on powyższego porównania 30/30 ani testu istotności.
- Archiwalny raport pokazuje wynik wraz z warunkami znanymi w chwili jego zapisu.
  Przeliczenie tego samego okresu według nowszej wiedzy jest oddzielnym wydaniem.

## 5. Historia, korekty i późniejsza weryfikacja

### Trzy rozróżniane daty i dwa tryby oglądania

Każde wydanie ma zakres obserwacji, moment przygotowania oraz osobne potwierdzenie
publikacji na stronie. Data importu nie zastępuje czasu pomiaru. Zaimportowana dziś
dawna historia może stworzyć dzisiejszą rekonstrukcję; nie udaje raportu opublikowanego dawniej.

Użytkownik wybiera **„Opublikowane wtedy”** albo **„Najnowsza korekta tego okresu”**.
Obie wersje są dostępne po stałym adresie. Etykieta zmiany wskazuje, czy pochodzi
z nowych obserwacji, korekty danych, ceny lub zmiany metody.

### Kontrakt wydania — proponowane pola

| Pole | Znaczenie |
|---|---|
| `schemaVersion`, `methodVersion` | Osobne wersje formatu i reguł wyliczeń/kwalifikacji. |
| `datasetId`, `reportId`, `revision`, `supersedes` | Zestaw pomiarów, trwała tożsamość wydania i powiązanie korekty. |
| `reportAsOf`, `generatedAt`, `periods` | Koniec danych dopuszczonych do raportu, czas przygotowania, dokładne przedziały. |
| `sourceRevision`, `sourceWatermarks` | Rewizje i aktualność gotowych wyników wykorzystanych w spójnym odczycie. |
| `metric`, `unit`, `cohort`, `basis` | Miara, jednostka, warunki próby, rodzaj wyceny i pomiaru. |
| `value`, `previous`, `change` | Gotowe wartości dla obu powierzchni; prezentacyjne zaokrąglenie dopiero na końcu. |
| `counts`, `coverage`, `exclusions` | Liczebność, pokrycie według właściwego mianownika i przyczyny odrzuceń. |
| `quality`, `preparation`, `comparable`, `reasons` | Osobno jakość dowodów, stan przetwarzania i możliwość porównania. |
| `priceBasis`, `rateCardVersion`, `modelMix` | Datowane ceny oraz kontekst interpretacji pojemności. |
| `appCommit`, `contentHash`, `evidenceHash` | Wersja kodu, kontrola integralności raportu i lokalnych danych do audytu. |

Publiczny format jest jawną listą dopuszczonych pól. Nie kopiuje automatycznie
wewnętrznego DTO; `sourceRevision` i szczegóły pochodzenia wymagają bezpiecznej
reprezentacji. Konta, ścieżki, maszyny, projekty, prompty i pojedyncze tury pozostają
prywatne. Jeżeli publikacja wymaga ciągłości anonimowej serii konta, identyfikator
jest losowy i trwale mapowany lokalnie; nie pochodzi z hasha emaila ani kolejności
kont, która może zmienić się po imporcie starszych danych.

### Zapis i cykl życia

1. Istniejący producent zapisuje gotowe agregaty. Raport odczytuje spójne rewizje;
   wynik z nieaktualnych zależności nie zastępuje nowszego.
2. Raz na pełny dzień UTC, po przygotowaniu zależności, aplikacja lokalnie zapisuje
   wydanie. Po ponownym uruchomieniu nadrabia brakujące dni tylko z oznaczeniem
   rekonstrukcji, jeżeli nie zachowała ówczesnego stanu wiedzy. Obsługuje też jawny
   raport okresu. Nie tworzymy automatyzacji w ramach tego planu.
3. Idempotencja wynika z zestawu, zakresu, metody i rewizji wejść; identyczne
   ponowienie zwraca to samo wydanie, zamiast mnożyć pliki po zmianie zegara.
4. Najpierw zapis pliku roboczego, walidacja i hash, potem atomowe zatwierdzenie.
   Wskaźnik `latest` zmienia się dopiero po sukcesie. Awaria zachowuje poprzednie
   poprawne wydanie. `preparing` nie zastępuje gotowego raportu pustymi liczbami.
   Trwale brakująca metryka, np. nieobsługiwany TTFT, ma jawny brak i nie blokuje reszty.
5. Zamknięte wydanie pozostaje niezmienne. Późne dane tworzą nową rewizję wraz
   z powodem, wykazem zmienionych metryk i odnośnikiem do poprzedniej.
   Osobno przechowujemy najnowszy raport według okresu i najnowszą rewizję danego
   okresu; korekta starego miesiąca nie zastępuje bieżącego raportu na stronie głównej.
6. Lokalny magazyn audytu jest przy wybranej bazie, przez resolver lokalnego stanu,
   np. `local-state/metric-reports/`; nie w TMP ani współdzielonym archiwum źródeł.
   Przenoszenie bazy uwzględnia go. Zachowuje raport, potrzebne agregaty wejściowe,
   histogramy TTFT i wersje reguł, bez pełnych kopii bazy lub oryginalnych rozmów.
7. Eksport kopiuje wyłącznie dopuszczony publiczny pakiet do repozytorium strony.
   Przygotowanie lokalnego raportu i eksport nie publikują nic do Internetu.
8. Wydanie strony zapisuje osobny dziennik: identyfikator raportu, commit strony,
   hash zbudowanych plików i wynik publikacji. `publishedAt` powstaje dopiero po
   potwierdzonym wdrożeniu; nie modyfikuje zamrożonego pliku raportu.

Retencja: zatwierdzone wydania i korekty zachowujemy bez automatycznego skracania.
Duże dowody są deduplikowane po treści; istniejące okna i dzienne segmenty historii
są referencjonowane, a nie powielane w pełnym zakresie w każdym raporcie. Pomiary
rozmiaru po symulacji dwóch lat decydują o indeksowaniu/podziale plików. Repozytorium
i zwykły backup skonfigurowanego lokalnego stanu chronią małe artefakty; kopia
całej bazy per raport jest zabroniona.

Weryfikator sprawdza integralność, wersję metody, wartości z zamrożonych agregatów,
sumy, percentyle i kwalifikację. Nie potrzebuje dzisiejszego stanu bazy do odczytu
raportu „wtedy”. Hash dowodzi zgodności plików, nie prawdziwości pomiaru u dostawcy.
Odtwarzanie pierwotnych faktów z archiwum ma osobny zakres; nie obiecujemy pełnego
odtworzenia stanu dawnej bazy, jeżeli źródła lub ich dawne rewizje nie zostały zachowane.

## 6. Interfejs aplikacji i strony

### Aplikacja

- W podstawowym Przeglądzie jeden zwarty pasek trzech faktów, po bieżących
  limitach. Każdy ma główną liczbę, krótki okres i stan danych; bez kolejnych
  stale otwartych tabel. Pasek zastępuje ewentualne powtórzenia tych samych KPI.
- „Pojemność za cenę” prowadzi do istniejącej Pojemności. „Szybkość” do istniejącego
  ekranu Szybkości. „Zmiany” otwiera historię wybranej miary w tych samych ekranach.
  Nie powstaje drugi silnik raportów ani nowa sekcja Portfolio.
- Dla szybkości domyślnie pokazujemy najczęściej używany, mierzalny model w zakresie,
  z jego nazwą; nie najszybszy wybrany dla atrakcyjnego wyniku. Brak próbki daje
  informację o braku, a istniejąca selekcja pozwala wybrać inną kohortę.
- Szczegóły: zakres, cena, próbka, pokrycie, metoda, wykluczenia i „Historia raportów”.
  Wybrany raport ma widoczną datę i stan historyczny, bez sugerowania odczytu na żywo.
- Przed zgodą dostępne jest wyłącznie wprowadzenie. Później `preparing`, brak,
  częściowość, dolna granica i poprzedni wynik podczas aktualizacji są odrębnymi stanami.
- Używamy istniejących Facts, HelpDot, wykresów, tabel i tokenów Paper atlas.
  Pełny interfejs i zapamiętane panele pozostają dostępne; desktop 1440/1920.

### Strona

- Na stronie głównej jeden krótki przegląd trzech tematów: liczba/wykres,
  zakres pomiaru, oznaczenie szacunku lub braku i przejście do szczegółów.
  Nie dodajemy drugiego zestawu obok obecnych demonstracji tych samych danych.
- `/capacity/` pozostaje miejscem pojemności, ceny i historii tych miar.
  Proponowane `/speed/` zbiera tempo, TTFT i historię szybkości z ogólnego kontraktu.
  Proponowane `/measurements/history/` jest indeksem niezmiennych wydań i korekt.
- Każda publikacja ma stały adres, np. `/measurements/reports/<reportId>/`,
  JSON do pobrania i metodę. `latest` jest tylko aktualizowanym odnośnikiem.
- Dwa tryby historii dotyczą tego samego okresu: opublikowany wynik i najnowsza
  korekta. Nie nadpisujemy dawnych opisów News nowymi wynikami bez oznaczenia rewizji.
- Wspólny pakiet raportu zapewnia zgodność czasu i metody pojemności/szybkości;
  każde okno porównania pozostaje jawne. Brak danych jednej sekcji nie tworzy zera.
- Nowe pełne raporty EN/PL; etykiety strony głównej obejmują jej istniejący zestaw
  języków. Zachowujemy obecny picker i działanie opisów powiązanych z ekranami.
- Strona działa samodzielnie po wyłączeniu aplikacji. Weryfikacja 1440/900/390,
  bez poziomego przewijania całej strony; długie wykresy przewijają się wewnątrz.

## 7. Kolejność wdrożenia i odpowiedzialność

| Etap | Repo / zakres | Gotowe, gdy |
|---|---|---|
| M1. Kontrakt i metoda | Aplikacja: proponowany `src/shared/metric-report.ts`, wspólne funkcje kwalifikacji; przykładowy publiczny JSON. | Ustalono jednostki, cenę, kohorty, stany i wersje; przykłady poprawne/brakujące/częściowe są czytelne bez UI. |
| M2. Wspólny raport | Aplikacja: istniejące czytniki pojemności, cen, szybkości i TTFT; proponowany producent/czytnik `metric-report-*`. | API i eksport pobierają te same zapisane wartości; tylko dotknięte okresy się aktualizują; GET nie zapisuje i nie skanuje historii. |
| M3. Niezmienne wydania | Aplikacja: magazyn przez resolver lokalnego stanu, eksporter, weryfikator, rejestr rewizji. | Ponowienie jest idempotentne, korekta zachowuje poprzednika, awaria nie niszczy `latest`, raport odtwarza się z zamrożonych agregatów. |
| M4. Trzy odczyty i historia w appce | `BasicOverview`, istniejące `Capacity` i `Speed`, nawigacja do historycznych raportów. | Użytkownik odczytuje trzy informacje bez otwierania rozbudowanej analityki; szczegóły mają dowód i stabilną historię. |
| M5. Publiczny pakiet i strona | Landing: walidator, `build:metrics` (propozycja), adaptery starych formatów, home/capacity/speed/archiwum. | Strona z samego pakietu pokazuje te same wyniki i rewizje; stare how-to i News nadal działają. |
| M6. Porównanie i przekazanie | Oba repo: lokalny smoke, sprawdzenie dwudniowej historii oraz korekty, dokumentacja publikacji. | Spełniono kryteria poniżej; gotowe osobne branche i lokalny podgląd, bez niezamówionego scalenia lub publikacji. |

Kolejność: M1 → M2 → M3; M4 i M5 mogą potem powstawać niezależnie na wspólnym
zatwierdzonym kontrakcie; M6 zamyka całość. Konstrukcja UI na fixture może ruszyć
po M1, lecz nie jest ukończeniem integracji. M2 nie musi czekać na scalenie onboardingu;
M4 zależy od `24c2d0f` lub jego zatwierdzonego odpowiednika na main.

Przy realizacji: osobna gałąź aplikacji `codex/metrics-history` i osobna gałąź
strony o tej samej nazwie. Używamy aktualnego aktywnego publicznego repo, nigdy
historii `tokenAtlasOrigin`. Nie przenosimy równoległych lokalnych zmian bez potrzeby.
Migracje źródłowe, jeżeli okażą się potrzebne, są dodatnie i nie resetują obliczeń;
aktywacja działającej instalacji jest odrębnym krokiem.

## 8. Kryteria odbioru i weryfikacja lokalna

1. **Jedna liczba:** identyczny raport/zakres/kohorta daje tę samą wartość i jakość
   w API, aplikacji, pliku publicznym i stronie, z różnicą tylko prezentacyjnego zaokrąglenia.
2. **Pojemność:** fixtures obejmują zmianę ceny/wersji planu, reset, promocję,
   częściowe ceny, mały przyrost, duplikat, brak ceny i darmowy plan. Niezależne
   ręczne wyliczenie sprawdza jednostki, m.in. pp kontra ułamek i brak podwójnego ×100.
   Przykład syntetyczny: 100 USD API przy przyroście 25 pp daje 400 USD API na okno;
   dalsze przeliczenie stosuje dokładnie jeden współczynnik miesiąca i cenę planu.
3. **Czas:** nierówne liczebności dni dowodzą poprawnego łączenia TTFT; test nie
   przechodzi dla średniej z median. Oddzielnie zero, brak, konflikt i niemożliwy czas.
   Tempo sprawdza sumy tokenów/czasów, bez średniej z szybkości.
4. **Porównywalność:** zmiana modelu, trybu, konta, ceny, metody lub promocji nie
   daje bezwarunkowego komunikatu „dostawca przyspieszył/obniżył limit”.
5. **Historia:** zapisz A, doimportuj starsze dane, zapisz korektę B. A zachowuje
   identyczne bajty/hash i adres, B wskazuje A i przyczynę; UI otwiera oba wyniki.
6. **Publikacja:** eksport i build bez wdrożenia nie ustawiają `publishedAt`.
   Awaria zapisu/builda/publikacji nie wskazuje niepełnego wydania jako aktualnego.
7. **Prywatność:** test listy pól odrzuca sekrety, ścieżki, identyfikatory kont,
   prywatne nazwy, surowe tury i histogramy pojedynczych pomiarów w pakiecie publicznym.
   Nowa starsza historia nie zamienia znaczeń anonimowych identyfikatorów serii.
8. **Przyrostowość:** restart, odświeżenie UI i eksport nie parsują archiwum; jedna
   korekta aktualizuje właściwe zależności. Próba dwóch lat pokazuje liczbę czytanych
   agregatów, zapisów i rozmiar dowodu, bez kopii całej bazy ani narastającego powielania historii.
9. **Strona:** build/test nie importuje aplikacji ani nie łączy się z jej serwerem.
   Stary snapshot v1 nadal działa w istniejących sekcjach; nowy format jest walidowany
   przed zastąpieniem aktywnego publicznego pakietu.
10. **UX:** pierwszy start bez danych, gotowe wyniki, niepełność, pauza, brak pomiaru
    i archiwalna rewizja mają osobne sprawdzone stany. Rzeczywisty podgląd aplikacji
    i strony pokazuje ten sam fixture; sprawdzamy klikanie, języki i szerokości.

Komendy weryfikacji dobieramy do zmian: celowane `bun test ./src/... ./scripts/...`,
`bun run typecheck`, build aplikacji; w landing także `build:news`, `build:howto`,
`build:home`, `build:speed` i nowy build raportów. Obowiązujące testy architektury
jednego źródła muszą przejść. React Doctor po zmianach React; timeout oznacza brak
werdyktu. Całość lokalnie, bez GitHub Actions. Testy używają syntetycznych danych.

Znane przed rozpoczęciem: dwie stare niezgodności hashy układu i problem znaczników
historycznej pojemności pełnego wykresu opisuje
[weryfikacja onboardingu](../onboarding-2026-10-30/implementation.md).
Błąd podwójnego ×100 musi być naprawiony i sprawdzony w M4 przed użyciem tego
wykresu do prezentowania nowych wyników; danych testowych nie dopasowujemy do błędu.

## 9. Poza pierwszym wydaniem

- Publiczne zbieranie danych społeczności i automatyczne publikowanie ich wyników.
- Wnioskowanie o jakości kodu, oszczędzonym czasie, produktywności lub jakości modelu.
- Nowe adaptery TTFT bez potwierdzonej semantyki źródła.
- Globalny ranking „najlepszy model” i ocena statystycznej istotności bez osobnego projektu metody.
- Automatyczna ocena historycznych prognoz osiągnięcia limitu. Ten kontrakt
  umożliwi ją później przez zamrożenie prognozy przed poznaniem wyniku, ale obecny
  zakres dotyczy trzech zleconych metryk i historii ich publikacji.
- Automatyczne wdrożenie, zmiana produkcyjnej bazy lub włączenie harmonogramu publikacji.

Plan jest gotowy do realizacji od M1; powyższe progi, zakres autora i sposób
normalizacji miesiąca są jawnymi założeniami pierwszego wydania. Ich późniejsza
zmiana wymaga nowej wersji metody, a nie nadpisania dawnych raportów.
