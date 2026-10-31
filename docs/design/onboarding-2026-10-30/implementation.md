# Implementacja i porównanie aplikacji

Data: 2026-10-31. Gałąź: `codex/onboarding-preview`.
Punkt odniesienia aplikacji: `main` / `d3e8a3b`.
Projekt podglądu: `106cdc3`. Właściciel 31 października zlecił wdrożenie tego
projektu do aplikacji na osobnej gałęzi, z pomocą Sol i Claude Opus.

## Co jest w aplikacji

- Wprowadzenie przed pobieraniem składników w launcherze oraz oddzielny,
  trzyetapowy wybór dostępu do danych w React.
- Trwała zgoda na lokalną historię, odczyty limitów, historię Claude z chmury
  i aktualizacje cen/kursów. Brak lub uszkodzenie zapisu po adopcji zamyka dostęp.
  Pusta, już zmigrowana baza nie jest uznawana za wcześniejszą instalację.
- Nowe instalacje zaczynają od widoku podstawowego i kompaktowych subskrypcji.
  Rozpoznane istniejące instalacje zachowują pełny widok i dotychczasowy dostęp.
- Podstawowy Przegląd czyta wspólne przygotowane raporty: limity/reset, zużycie,
  projekty. Nie ma danych wpisanych na sztywno. Braki, przybliżenia i dolne granice
  pozostają jawne; ekwiwalent API nie jest płatnością za abonament.
- Przełącznik Podstawowy/Pełny, zapamiętywane panele i wyraźny uchwyt przywracania
  ukrytych subskrypcji. Obecne pełne analizy pozostają dostępne.
- Wstrzymanie nowych jednostek pracy i wznowienie z ukończonego punktu. Bieżąca
  bezpieczna jednostka kończy się przed stanem „wstrzymano”; w tym czasie UI
  pokazuje kończenie pracy. Dotyczy również etapów przenoszenia archiwum.
- Dobrowolny czterokrokowy przewodnik, krótsze szczegóły i pomoc odnosząca się do
  konkretnego profilu Claude. Pauza lub zmiana gęstości nie przebudowuje historii.
- Lokalnie dostarczane IBM Plex Sans/Mono z licencjami OFL. Wprowadzenie nie
  pobiera fontów ani nie wykonuje preconnect do Google Fonts.

Sol implementował backend, React i izolowane porównanie. Claude Opus 5.5/high
ocenił statycznie przeniesienie własnego prototypu do komponentów; jego pięć
poprawek dotyczących hierarchii, kontrolek, panelu i zwięzłości zostało zastosowanych.
Niezależny Sol sprawdził kod i scenariusze pozytywnego importu, odmowy i wznowienia.

## Uruchomienie obu wersji obok siebie

Porównanie pokazuje **rzeczywiste skompilowane aplikacje**: źródła `main` i tej
gałęzi. Obie używają jednego małego, wygenerowanego zbioru: 2 konta, 30 zdarzeń,
3 projekty, przygotowane wspólne rejestry i rzeczywiste API raportów.
Nie jest to kopia prywatnej bazy. Dane są oznaczone paskiem „dane testowe”.

W PowerShell, z katalogu worktree tej gałęzi i przy istniejących zależnościach:

```powershell
$comparisonRoot = Join-Path (Get-Location).Path 'TMP\onboarding-comparison'
bun run vite build --outDir (Join-Path $comparisonRoot 'candidate-public')
Push-Location ..\tokenAtlas
bun run vite build --outDir (Join-Path $comparisonRoot 'main-public')
Pop-Location
bun --no-env-file run ./scripts/onboarding-preview.ts
```

Przykład zakłada sąsiedni checkout `tokenAtlas` na `main`. Dla innego układu
katalogów skompiluj tamtą wersję do osobnego folderu i przekaż
`--main <folder> --candidate <folder>`. Ścieżki wyjścia Vite muszą być absolutne,
bo względny `outDir` jest liczony od `src/web`, nie od katalogu polecenia.

Program wypisuje adresy `ONBOARDING_CANDIDATE_URL` i `ONBOARDING_MAIN_URL`.
Porty przydziela system wyłącznie na `127.0.0.1`, bez zajmowania portu działającej
instalacji. `--ready` otwiera od razu przygotowany pulpit. Przycisk „Pierwszy start
od nowa” przywraca jedynie stan testowego wprowadzenia.

`q` i Enter albo Ctrl+C kończy oba serwery i usuwa wygenerowany katalog sesji.
Kompilacje pozostają w `TMP/onboarding-comparison/`; manifest aktywnej sesji
podaje adresy, odizolowane ścieżki i zakres dopuszczonych operacji.

### Granice środowiska porównania

Nie uruchamia ono sond dostawców, pobrań chmury, autentykacji ani producentów
pracujących na prawdziwych źródłach. Zgoda, preferencje i pauza korzystają z
rzeczywistego zapisu stanu w testowej bazie/jej lokalnym katalogu. Pauza w tym
środowisku prawidłowo nie zgłasza aktywnego producenta; granice prawdziwej pracy
sprawdzają osobne testy integracyjne.

Zmiana katalogów, kont, synchronizacja i operacje destrukcyjne są blokowane.
Kreator może potwierdzić wyłącznie niezmienione, już zadeklarowane źródła testowe.
To potwierdzenie jest idempotentne i nie przepisuje konfiguracji instalacji.
Wspólny lokalny arkusz fontów jest wstrzykiwany tylko w tym środowisku, by obie
wersje miały identyczną typografię bez zewnętrznych żądań; zbudowane pliki i kod
`main` nie są zmieniane. Polityka CSP odrzuca połączenia z zewnętrznymi usługami.

## Zgoda, pobieranie i zapis

Pierwsza zgoda launchera jest zapisywana w `.dev-cache/component-access.json`
i poprzedza instalator/aktualizator Bun, pakiety, parser lub budowę przez Cargo.
Możliwe źródła składników to Bun/GitHub, rejestr pakietów i crates.io przy budowie
ze źródeł. Brak potwierdzenia lub niepoprawny rekord przerywa przygotowanie.

Druga zgoda dotyczy danych. Jest przechowywana przy wybranej bazie przez istniejący
resolver `databaseLocalStateRoot`, w `onboarding.json`. Marker adopcji obok zapisu
oraz `setup:onboarding-adopted-v1` w istniejącej tabeli `meta` zapobiegają uznaniu
utraty lokalnych ustawień za zgodę starszej instalacji. Nie dodano migracji schematu
ani resetu rejestrów. Nowe źródła zapisywane są przed potwierdzeniem dostępu;
istniejące deklaracje abonamentów pozostają zachowane.

Odczyty limitów korzystają z integracji skonfigurowanych dostawców. Claude cloud
korzysta z API sesji wybranych profili i zaufanego logowania; aktualizacja kursów
korzysta z NBP. Archiwum może zawierać rozmowy, argumenty narzędzi i fragmenty kodu.
Wybór samej chmury ogranicza parser do zadeklarowanych katalogów chmurowych;
nie uruchamia kolektora lokalnych oryginałów ani pełnego skanowania archiwów.

Zmiana zgody dotyczy kolejnych operacji, nie usuwa zachowanych danych. Ponowne
włączenie pracy wznawia zapisane kolejki. Aktualizacja wyłącznie preferencji UI
nie uruchamia producentów. Komponenty pulpitu oczekują na stan zgody przed
montowaniem odczytów analitycznych.

## Weryfikacja i ograniczenia

- Backend: zestaw końcowy 45 testów / 227 asercji oraz dodatkowy zestaw utrzymania,
  odczytów, pauzy, kursów i launchera 52 testy / 365 asercji. Zestawy częściowo
  się pokrywają; nie sumujemy ich jako liczby unikalnych testów.
- Prawdziwy parser na małych plikach syntetycznych: pierwszy lokalny import
  publikuje 11 tokenów, wyłącznie chmura 7 tokenów. Niedozwolone odczyty lokalnych
  źródeł/poświadczeń: 0. Wznowienie zachowuje fakty bez duplikacji.
- React: celowane testy bramki, kolejności zapisów, błędów i ponowień, preferencji,
  przewodnika, sum i kroczącego zakresu. Przegląd „Wszystkie” uwzględnia nowe dane
  bez przeładowania; zamknięte historyczne okresy zachowują swoje granice.
- Porównanie HTTP: startup, zasoby obu kompilacji, wspólne raporty/fonty,
  ograniczenia ścieżek i zapisów, potwierdzenie danych testowych oraz sprzątanie.
  Końcowy zestaw: 12 testów / 207 asercji, w tym rzeczywiste odczyty bieżącego
  i wcześniejszych okien obu kont oraz każdy wynik wewnątrz odpowiedzi zbiorczej.
- Kontrola typów i kompilacje obu wersji przechodzą. Paper atlas nie zgłasza
  naruszeń tokenów. Dwa istniejące hashe zatwierdzonego układu (App i import fontów)
  zaktualizowano dla jawnie zleconej zmiany z 31 października.
- Końcowy zestaw React/układu: 76 zaliczeń i 2 stare niezgodności hashy
  `main.tsx` / `AppHeader.tsx`. Te dwa pliki nie zmieniły się w tej gałęzi;
  identyczne niezgodności odtworzono na `main` / `d3e8a3b`. Nie przepisano ich
  oczekiwań przy okazji tego wdrożenia. Wszystkie pozostałe sprawdzenia zestawu,
  w tym zmienione zachowania i zatwierdzone hashe App/tokenów, przeszły.
- Testy używają jawnych ścieżek `./src/...` i `./scripts/...`, aby Bun nie dobierał
  roboczych kopii testów utworzonych przez narzędzia w `TMP/`.

React Doctor **nie zwrócił werdyktu**: pierwsza próba utknęła podczas sprzątania
procesu w sandboxie; próba poza nim przekroczyła limit 240 s, a końcowe uruchomienie
już pobranego CLI bez instalacji/oceny sieciowej przekroczyło 120 s. Nie traktujemy
tego jako wyniku PASS. Logi pozostają w lokalnym `TMP/react-doctor-20261031-final/`.

Końcowa kontrola rzeczywistej aplikacji w przeglądarce obejmuje trzy kroki
pierwszego startu po polsku, potwierdzenie zakresu i przejście do pulpitu,
Podstawowy/Pełny, ukrywanie/przywracanie subskrypcji, niezależne zwijanie
nawigacji, pauzę/wznowienie oraz cztery kroki przewodnika. Obejrzano jasny widok
w 1440×900 i ciemny w 1920×1080 bez poziomego przepełnienia. Wykryty podczas
tej próby mylący status po pauzie poprawiono: kolejka nie oznacza już trwającej
pracy, a błędy i ostrzeżenia zachowują pierwszeństwo. Dodatkowe 28 testów
StatusBar/App i kontrola typów przeszły; niezależny przegląd potwierdził zmianę.
Interakcje DOM miewały timeouty CDP; ścieżkę ukończono przez natywną dostępność
tej samej przeglądarki. Próby React DOM, HTTP i parsera mają osobny zakres dowodu.

Pełny widok ujawnił istniejący również na `main` błąd geometrii historycznego
znacznika w `src/web/components/WindowForecastPanel.tsx`: `cap / rate` już ma
jednostkę punktów procentowych, a dodatkowe `* 100` powiększa go stokrotnie.
W danych porównania 101,895 pp daje pozycję 4075,8% po przeskalowaniu wykresu;
powstaje poziome przepełnienie pełnego widoku. To osobne ustalenie, bez zmiany
tej części aplikacji lub danych testowych w celu ukrycia problemu. Podstawowy
widok nie używa tego wykresu i mieści się w sprawdzonych szerokościach.

Nie sprawdzano połączeń z prawdziwymi kontami ani alertów Nortona. Nie zmieniano
działającej instalacji, jej danych, archiwum czy zainstalowanych plików. Nie
uruchamiano GitHub Actions. Gałąź nie jest scalona ani opublikowana.
