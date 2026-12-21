# Spokojny pierwszy start i widok podstawowy

Status 2026-10-31: **wdrożenie w aplikacji na osobnej gałęzi porównawczej**.
Instrukcja uruchomienia i zakres dowodu: [implementation.md](implementation.md).
Poniższy plan i statyczny prototyp zachowują punkt odniesienia projektu z 30 października.
Data: 2026-10-30. Gałąź: `codex/onboarding-preview`.
Punkt odniesienia: `main` / `d3e8a3b66b226d57bb9034976267e1e6761e3c16`.

## Jak obejrzeć i porównać

Otwórz [podgląd](preview/index.html) w przeglądarce, także bez serwera przez dwuklik.
Zakładki podglądu: „Pierwszy start”, „Pulpit” i „Co się zmieni”. W pulpicie można
przełączać Podstawowy / Pełny, sterować subskrypcjami, wstrzymać symulowany import,
otworzyć konkretny problem i przejść cztery wskazówki.

„Obecna aplikacja” otwiera istniejący lokalny adres `http://127.0.0.1:7331`.
To osobna, działająca instalacja; jej kod i dane nie są zmieniane przez prototyp.
Jeśli nie działa, porównanie źródłowe poniżej pozostaje dostępne. Nie uruchamiaj
`_dev.bat` z tego worktree tylko po to, żeby obejrzeć propozycję.

Podgląd zawiera wyłącznie jawnie przykładowe liczby. „Pełny” pokazuje proponowane
odsłanianie szczegółów, **nie jest kopią obecnego pulpitu ani pełnym produktem**.
Postęp, zgoda i pauza są symulacją. Żaden przycisk nie importuje danych, nie
instaluje składników ani nie łączy kont. Prototyp nie używa API aplikacji.
Style przycisków, pól i faktów pochodzą z obecnego `ui.css`; kopia `tokens.css`
ma usunięty zewnętrzny import fontów. Fonty korzystają z lokalnej dostępności.
Nie jest to pomiar wydajności ani test rzeczywistej blokady przed zgodą.

## Cel i granice

Nowa osoba ma wiedzieć, co program zrobi z komputerem, wybrać zakres i zobaczyć
pierwszy użyteczny wynik bez znajomości całej analityki. Doświadczony użytkownik
zachowuje pełne możliwości i swój układ. Bogactwo danych pozostaje w aplikacji.

Zakres: pierwszy start, informacja o dostępie, kontrola pracy, gęstość pulpitu,
panele boczne, kontekstowe szczegóły i dobrowolny samouczek. Desktop tylko.
Zachowujemy [Paper atlas](../paper-atlas.md), nazwy pojęć, precyzję i wspólne
rejestry. Nie przebudowujemy obliczeń ani nawigacji całej aplikacji.

Właściciel 31 października zlecił także implementację do aplikacji na tej gałęzi
i uruchomienie osobnego porównania. Działająca instalacja, publikacja i scalenie
pozostają poza tą zmianą.

## Punkt wyjścia potwierdzony w źródłach

| Dziś | Skutek dla nowej osoby | Propozycja |
|---|---|---|
| `_dev.bat` przygotowuje Bun, zależności, parser i interfejs przed pokazaniem konfiguracji | Pobieranie zaczyna się zanim użytkownik pozna działanie | Wprowadzenie przed pierwszym pobraniem; dalej gotowa paczka użytkowa |
| `FirstRun.tsx` zaczyna od archiwum, konfiguracji, bazy, plików tymczasowych i snapshotów | Pierwszym zadaniem jest zrozumienie architektury plików | Najpierw cel i zakres dostępu; ścieżki w rozwijanych ustawieniach |
| `server-lifecycle.ts` ma oczekiwanie na potwierdzenie folderów przed pierwszym importem | Istnieje bramka, ale nie obejmuje wcześniejszych pobrań launchera ani całego kontraktu dostępu | Rozszerzyć istniejącą bramkę; nie traktować `locations_confirmed` jako zgody na wszystkie połączenia |
| `useRailMode()` wybiera full/compact/none według szerokości okna | Użytkownik nie wybiera sam gęstości subskrypcji | Jawne Kompaktowy / Pełny / Ukryty, niezależne od zwijania menu |
| `StatusBar.css` nadaje kolumnom szczegółów wysokość okna | Mało treści może zajmować cały ekran | Wysokość treści, limit wysokości, przewijanie przy nadmiarze |
| Pasek stanu prowadzi do zbiorczych zdarzeń; pomoc chmury ma osobny drawer | Konkretne ostrzeżenie nie daje od razu konkretnej odpowiedzi | Cel szczegółów z identyfikatorem problemu i właściwą akcją |

Źródła: [launcher](../../../_dev.bat), [FirstRun](../../../src/web/screens/FirstRun.tsx),
[cykl życia](../../../src/server/server-lifecycle.ts),
[panele](../../../src/web/lib/useBreakpoint.ts),
[status](../../../src/web/components/StatusBar.tsx),
[rozmiar szczegółów](../../../src/web/components/StatusBar.css),
[pomoc chmury](../../../src/web/components/CloudSessionsHelp.tsx),
[prywatność](../../../PRIVACY.md).
To inspekcja źródeł, nie odtworzenie problemu Nortona ani audyt wszystkich połączeń.

## Proponowana ścieżka pierwszego uruchomienia

1. **Poznaj tokenAtlas.** Jedno zdanie o korzyści i trzy pytania: ile mam limitu,
   ile używam, na jakie projekty. Można obejrzeć demo bez podłączania źródeł.
2. **Wybierz dane i dostęp.** Osobno lokalna historia, odczyty limitów kont,
   historia z chmury i aktualizacja cenników/kursów. Zakres archiwizowanych treści,
   odbiorcy połączeń oraz miejsce zapisu są widoczne przed potwierdzeniem.
3. **Sprawdź podsumowanie.** Dokładnie wybrane operacje i przycisk
   „Rozpocznij przygotowanie i analizę”. Cofnięcie i wyjście niczego nie rozpoczynają.
4. **Obserwuj pracę.** Pobrane składniki / odczyt historii / pobranie wybranej chmury /
   obliczenia mają różne nazwy. Pulpit udostępnia gotowe dane, oznaczając zakres braków.
5. **Poznaj pulpit, jeśli chcesz.** Samouczek dostępny podczas pracy i później w Pomocy.

### Kontrakt zgody: dwa miejsca, jeden zakres

Nie da się zablokować pobrań launchera przyciskiem renderowanym przez zależności,
które dopiero trzeba pobrać. Przed uruchomieniem instalatora Bun / instalacją
pakietów / pobraniem parsera potrzebny jest lokalny ekran dostarczony w paczce
albo prosty komunikat launchera z świadomym potwierdzeniem i anulowaniem.
Docelowy instalator powinien dostarczać gotowe zasoby i mieć udokumentowane
pochodzenie oraz weryfikację. Technologię pakowania dobieramy po inwentaryzacji;
nie przepisujemy teraz aplikacji na nowy framework desktopowy.

Zgoda na składniki programu nie oznacza zgody na odczyt historii kont.
Przed zatwierdzeniem źródeł bramka obejmuje automatyczne sondy, import chmury,
harmonogramy, watcher i ręczne trasy uruchamiające pracę. Domyślnie brak zgody
oznacza brak tych operacji, również po restarcie i przy awarii odczytu ustawień.
Wstępne wykrycie istniejących folderów może odczytać wyłącznie metadane lokalizacji;
odczyt treści i archiwizacja czekają. Ten wyjątek ma być opisany użytkownikowi.

Nowa instalacja nie łączy opcjonalnych źródeł bez wyboru. Nowe uprawnienie w
aktualizacji wymaga potwierdzenia tego rozszerzenia, bez ponownego importu historii.
Istniejąca instalacja zachowuje zadeklarowane źródła i stan pracy, ale stary zapis
folderów nie jest przedstawiany jako historyczny dowód zgody na nowy zakres.
Zmiana dostępu działa na przyszłe operacje i nie usuwa wcześniej zapisanych danych.

Zapis stanu dostępu: wersja zakresu, wybrane źródła i operacje, data potwierdzenia,
etap przygotowania; przez istniejące funkcje ustawień lokalnej instalacji.
Samouczek i gęstość UI są oddzielne od uprawnień. Wyczyszczenie stanu przeglądarki
nie uruchamia importu ani nie usuwa postępu. Zgoda nie może istnieć tylko w localStorage.

Przed przygotowaniem ekranu potrzebna jest kompletna mapa połączeń: także fonty,
cenniki, kursy, aktualizacje, próby odczytu limitów i uruchamiane podprocesy.
Fonty pierwszego startu dostarczać lokalnie. Nie obiecywać „zero sieci”, jeśli
którykolwiek zasób wprowadzenia wymaga połączenia. Archiwum może zawierać rozmowy,
argumenty narzędzi, fragmenty kodu i metadane; lokalne foldery synchronizowane przez
zewnętrzną usługę dziedziczą jej zasady udostępniania.

### Postęp i wstrzymanie

Nazwy etapów i liczniki pochodzą z rzeczywistego stanu producentów. Nie wprowadzamy
sztucznych procentów ani stałego czasu oczekiwania. Gdy zakres jest nieznany,
pokazujemy etap i liczbę wykonanych operacji bez udawania ETA.
„Wstrzymaj” zatrzymuje planowanie kolejnych jednostek pracy; bieżąca transakcja
dochodzi do bezpiecznego punktu. Wtedy UI potwierdza „Wstrzymano”. Wznowienie,
restart i ponowienie zachowują ukończoną pracę. Ekrany nadal czytają gotowe rejestry.
Wstrzymanie pobierania i przerwanie obliczeń wymagają osobnej weryfikacji możliwości
istniejących workerów; sam przycisk w prototypie tego nie implementuje.

## Widok podstawowy i pełny

Nowa instalacja: podstawowy. Istniejąca: pełny i dotychczasowe preferencje.
Przełącznik dostępny stale; bez automatycznego „awansu” po czasie.
Wspólny wybór konta, zakresu dat, jednostek i te same definicje wyników.
Przełączenie nie uruchamia synchronizacji, odbudowy ani ponownej wyceny.

Podstawowy Przegląd pokazuje: aktualne limity i reset, zużycie z jednym wykresem,
najważniejsze projekty. Brak sondy to „Brak odczytu”, nie 0%; niegotowa historia
to informacja o pokryciu, nie zero tokenów. Brak danych daje jedną sensowną akcję
wyboru źródeł. Kwota faktycznej płatności i ekwiwalent API mają oddzielne etykiety.

W pierwszej wersji nie zmieniamy adresów ekranów ani znaczenia obecnej nawigacji.
Rzadsze analizy odsłania „Więcej analiz”, a wejście z linku w szczegół działa
również w podstawowym trybie. Powrót zachowuje kontekst. Tryb pełny korzysta
z obecnych ekranów; prototyp prezentuje jedynie ideę dodatkowej treści.

### Panele i szczegóły

- Menu i subskrypcje mają niezależne, nazwane sterowanie.
- Preferencja pełny/kompaktowy/ukryty jest zapamiętana. Zwężenie okna może czasowo
  ograniczyć panel, ale nie nadpisuje świadomego wyboru; po poszerzeniu wraca.
- Ukryty panel ma widoczny przycisk „Pokaż subskrypcje”, osiągalny klawiaturą.
- Kompaktowy panel pokazuje konto, najważniejszy licznik i reset. Istotna flaga
  braków/błędu pozostaje widoczna. Wybór licznika używa istniejącego kontraktu dostawcy.
- Szczegóły pracy: zawartość + maksymalna wysokość; duże raporty pozostają w drawerach.
- Problem chmury: konto, przyczyna, wpływ na wyniki, następna akcja; wspólny komponent
  z parametrem celu, bez rozjeżdżających się kopii komunikatów.
- Escape, powrót fokusu i obsługa klawiatury zachowane. Kolor nie jest jedynym sygnałem.

### Samouczek

Cztery kroki: limity, zużycie, projekty, panele i pełny widok. Wyłącznie na żądanie,
po jednej wskazówce, Dalej/Wstecz/Pomiń. Brakujący lub schowany cel nie blokuje UI.
Przerwanie importu, błąd i przełączenie trybu nie uruchamiają go ponownie.
Treść wprowadzenia jest świadomym wyjątkiem od krótkich etykiet pulpitu;
objaśnienia analityki nadal trafiają do HelpDots i szczegółów.

## Etapy implementacji do zatwierdzenia

| ID | Wynik etapu | Główne miejsca | Zależności / dowód |
|---|---|---|---|
| ONB-01 | Inwentaryzacja wszystkich pobrań i dostępów, schemat stanów zgody i aktualizacji | `_dev.bat`, `scripts/dev/*`, `PRIVACY.md`, lifecycle, sondy, cenniki/fonty | Nowa i istniejąca instalacja, rzeczywiste adresy i procesy; osobne rozpoznanie alertu Nortona |
| ONB-02 | Zgoda przed składnikami i przed pracą na danych; treść pierwszego startu | launcher, `FirstRun`, `api-setup`, `api-router`, ustawienia lokalne, lifecycle | ONB-01; test braku sieci/odczytu treści przed zgodą, również przez API i po restarcie |
| ONB-03 | Czytelny postęp, pauza/wznowienie, szczegóły konkretnego problemu | `StatusBar`, `SyncActivity`, `CloudSessionsHelp`, kontrola istniejących workerów | ONB-02; bez utraty ukończonych zapisów, bez resetu kolejki |
| ONB-04 | Ręczne sterowanie panelami i dopasowanie rozmiaru szczegółów | `App`, `Sidebar`, `useBreakpoint`, `SubscriptionCards`, `StatusBar.css` | Niezależny mały etap; porównanie obu motywów, preferencji i klawiatury |
| ONB-05 | Podstawowy Przegląd, przełącznik Pełny i wejścia do szczegółów | `App`, `Overview`, `screens`, istniejące czytniki/komponenty | ONB-04; te same liczby i kontekst co w pełnym, brak dodatkowych obliczeń |
| ONB-06 | Dobrowolny samouczek i próba z nowymi użytkownikami | shell, zakotwiczenie wskazówek, Pomoc, lokalne preferencje | ONB-03/05; 4 kroki, pominięcie, wznowienie, brak ukrywania ważnych ostrzeżeń |

Kolejność integracji: ONB-01 → ONB-02 → ONB-03; ONB-04 może powstać niezależnie,
następnie ONB-05 i ONB-06. Gotowa paczka instalacyjna to dalsza część ONB-01/02,
po wyborze sposobu dystrybucji. Nie mieszamy jej z pierwszym przeglądem wyglądu.
Każdy etap kończy się własnym porównaniem A/B i lokalną weryfikacją.

## Kryteria odbioru całej zmiany

1. Przed potwierdzeniem nie ma pobierania składników ani pracy poza jawnie opisanym
   lokalnym wykryciem folderów. Inspekcja logów/żądania i syntetyczne źródła to dowód;
   sam brak paska postępu nim nie jest. Anuluj, zamknięcie, odświeżenie i restart
   nie udzielają zgody. Ręczna trasa nie omija bramki.
2. Opcjonalny import chmury uruchamia się tylko dla wybranego źródła. Brak logowania
   daje konkretną akcję, nie serię powtarzających się ostrzeżeń.
3. Wstrzymanie/wznowienie i awaria po częściowym imporcie zachowują zapisany postęp.
   Żaden przełącznik UI nie przebudowuje historii; gotowe rejestry pozostają czytelne.
4. Podstawowy i pełny mają identyczne liczby dla tych samych filtrów, w tym braki,
   częściowe pokrycie, stare odczyty i rozróżnienie API/abonament.
5. Nowy użytkownik dostaje podstawowy, istniejący zachowuje pełny i ustawienia.
   Zmiana rozmiaru okna nie kasuje preferencji panelu. Odtworzenie ukrytego panelu
   jest widoczne i dostępne klawiaturą.
6. „Niepełna historia Claude” prowadzi do właściwego konta i przyczyny, a ogólny
   stan pracy do listy zadań. Krótka treść nie zajmuje całego ekranu.
7. Samouczek nie zaczyna się sam, daje się pominąć i powtórzyć; nie zasłania akcji
   zatrzymania ani błędu. Dialog zamyka się Escape i zwraca fokus.
8. Desktop 1440×900 i 1920×1080, jasny/ciemny motyw, brak poziomego przepełnienia
   i obciętych akcji. Nie projektujemy widoku mobilnego.
9. Lokalnie: celowane testy zgody i wznowienia, porównania danych i UI, typecheck,
   build do izolowanego wyjścia, React Doctor dla zmian React, smoke syntetyczny.
   Bez GitHub Actions i kopii rzeczywistej bazy do rutynowej weryfikacji.
10. Próba z 3–5 nowymi osobami: bez podpowiedzi wyjaśniają zakres przed startem,
    znajdują limit/reset, wstrzymują pracę i zwijają panel. Notujemy ukończenie,
    czas i potrzebę pomocy; nie traktujemy tej próby jako statystycznego badania.

## Ryzyka i decyzje pozostawione na kolejny etap

- Norton: potrzebny dokładny alert, nazwa/wersja pliku i etap uruchomienia.
  Nie zakładamy fałszywego alarmu i nie zalecamy wyłączania ochrony.
- Pełna mapa sieci/podprocesów jeszcze nie powstała; przykładowa lista w prototypie
  nie jest kompletną deklaracją uprawnień gotowego wydania.
- Pauza wymaga kontroli wszystkich producentów objętych zakresem. Wersja, która
  jedynie zatrzymuje animację, nie spełnia odbioru.
- Pierwsze użyteczne wyniki wcześniej: korzystać z istniejącego przyrostowego
  przetwarzania. Priorytetyzację świeżych danych planować dopiero po pomiarze;
  nie obiecywać arbitralnego czasu ani pełnej historii po kilku sekundach.
- Wybór nowego formatu dystrybucji i podpisywanie wydania są osobnym wynikiem
  technicznym. Nie są spełnione przez makietę ani hash parsera.

## Stan wykonania

- [x] Osobna gałąź i worktree z zapisanym SHA punktu odniesienia.
- [x] Plan, kolejność, kontrakt zgody i kryteria odbioru.
- [x] Interaktywny podgląd na syntetycznych danych.
- [x] Implementacja ONB-01–06 w aplikacji; zakres sprawdzeń i ograniczenia w implementation.md.
- [ ] Próba z nowymi użytkownikami.
- [ ] Aktywacja i scalenie po decyzji właściciela.

Wyniki kontroli prototypu są zapisane w [verification.md](verification.md).
