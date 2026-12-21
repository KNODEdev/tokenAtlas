# Wdrożenie trzech metryk i historii raportów

Gałąź aplikacji: `codex/metrics-history`, baza `ecd9d7a` (z onboardingiem).
Gałąź strony: `codex/metrics-history`, baza `master` / `4609695`.
Porównanie aplikacji odnosi się do `main` / `9250aa6`. Podczas prac główna gałąź
otrzymała UR-014; zmiany te scalono do gałęzi metryk i odświeżono obie kompilacje.
Pierwszy etap porównania odnosił się do `d3e8a3b`.
Zakres i metoda: [plan](README.md). Weryfikacja lokalna; bez GitHub Actions.

## Co wdrożono

- Wspólny kontrakt i metoda dla pojemności API względem datowanej ceny planu,
  tempa długich odpowiedzi, TTFT oraz zmian 30/30 i 7/7 dni.
- Przyrostowo przygotowane odczyty pojemności i czasów są wejściem do raportu.
  Publiczny eksport i aplikacja używają tego samego zapisanego raportu.
- Zapisane wersje i dowody pozostają niezmienne; korekta ma nowy identyfikator,
  numer rewizji i poprzednika. Korekta dawnego okresu nie wypiera aktualnego okresu.
- Lokalne archiwum przy wybranej bazie: `local-state/metric-reports/`, przez wspólny
  resolver lokalizacji. Składa się z indeksu, raportów i deduplikowanych segmentów
  dowodu. Nie jest kopią bazy ani drugim rejestrem bieżących obliczeń.
- Codzienne zapisy i korekty pracują w istniejącym procesie tła, z poszanowaniem
  zgody i pauzy. Datowane zmiany w sumach czasów, pojemności oraz okresach kont/planów
  oznaczają właściwe zależności. Stan gotowości odczytu pozostaje osobny od raportu.
- GET najnowszego raportu lub konkretnego wydania nie liczy historii. Mały znacznik
  publikacji współpracuje z istniejącym odświeżaniem UI; stare liczby pozostają
  widoczne podczas przygotowania nowej wersji.
- Podstawowy Przegląd ma trzy zwarte odczyty, a Pojemność i Szybkość dostęp do
  historii. Wszystkie konta wymagają jawnego wyboru subskrypcji raportu; nie są
  przedstawiane jako jeden zagregowany pomiar.
- Strona buduje krótkie zestawienie, `/capacity/`, `/speed/`, historię oraz stałe
  adresy poszczególnych raportów z JSON. Wszystkie nowe liczby pochodzą z eksportu.
  Stare News/how-to nadal przyjmują swoje dotychczasowe publiczne snapshoty.

Sol implementował aplikację, kontrakt danych i stronę. Niezależny Sol sprawdzał
zapis, obliczenia i integrację. Claude Opus 5.5/high wykonał konsultację wizualną
(14 tur): hierarchia trzech faktów, sposób pokazywania historii i korekt, krótkie
etykiety, brak nowych kart/palety. Jego wskazówki zastosowano z użyciem Facts,
HelpDot, Picker, Tabs i istniejącego drawera; strona dodaje tylko lokalne reguły
układu w `metrics.css`. To była konsultacja kodu i kompozycji, nie niezależny test
przeglądarkowy wykonany przez Claude.

## Podglądy do porównania

Uruchomiony zestaw składa się z czterech serwerów wyłącznie na `127.0.0.1`:
nowa aplikacja, aplikacja main, nowa strona i strona master. Porty przydziela system;
aktualne adresy są wypisane przez runner i zapisane w `metrics-manifest.json`.

Runner tworzy jedną syntetyczną bazę: 2 konta, 966 zdarzeń, 3 projekty, dziesięć
tygodni odczytów. Zwykłe przygotowanie rejestru, timingów i pojemności zasila
rzeczywisty producent raportów. Jawne syntetyczne odczyty TTFT są dodane do jego
kanonicznych histogramów. Dwa dni i korekta starszego dnia pokazują historię.
Strona dostaje dokładnie ten sam publiczny pakiet co aplikacja.

Nie uruchamiamy logowania, sond dostawców, pobrań chmury ani procesów pracujących
na prywatnym archiwum. Starsze demonstracje na stronie nadal pokazują dotychczasowe
publiczne snapshoty; nowe trzy metryki są wyraźnie oznaczone jako dane testowe.
Brak potwierdzonej publikacji pozostaje brakiem daty publikacji.

Z katalogu worktree aplikacji, przy przygotowanych zależnościach:

```powershell
$comparison = Join-Path (Get-Location).Path 'TMP\metrics-comparison'
bun run vite build --outDir (Join-Path $comparison 'candidate-app')
bun --no-env-file run ./scripts/metrics-preview.ts
```

Runner używa uprzednio przygotowanej kompilacji aplikacji main
`TMP/metrics-comparison/main-9250aa6-app` oraz statycznej strony z archiwum Git
`TMP/metrics-comparison/landing-main-source/landing`. Te robocze kopie nie są
częścią repo. Aby przygotować je w innym checkoutcie, wyeksportuj wskazane wyżej
commity przez `git archive`, zbuduj aplikację do osobnego absolutnego `outDir`,
a następnie podaj ścieżki jawnie:

```powershell
bun --no-env-file run ./scripts/metrics-preview.ts `
  --app-candidate ABSOLUTE_CANDIDATE_BUILD `
  --app-main ABSOLUTE_MAIN_BUILD `
  --site-source ABSOLUTE_LANDING_SOURCE_REPO `
  --site-main ABSOLUTE_BASELINE_LANDING_DIRECTORY
```

`--site-source` musi zawierać implementację `build:metrics`. Runner buduje nową
stronę w wygenerowanym katalogu sesji; nie zastępuje `landing/` ani plików publicznych
pomiarów. `q` i Enter kończy cztery serwery i usuwa wyłącznie tę syntetyczną sesję.
Kompilacje aplikacji i źródłowe archiwum wersji odniesienia pozostają do ponownego użycia.

## Obsługa trwałej historii

Poniższe komendy są przeznaczone dla skonfigurowanej instalacji i przygotowanych
wyników. W tym wdrożeniu sprawdzano je na fixture, bez eksportowania danych autora.
`capture` otwiera bazę tylko do odczytu i zapisuje lokalny dowód; nie uruchamia
importu, migracji, odbudowy ani połączenia z dostawcą. Konfiguracja kont i katalogu
musi pochodzić z tej samej instalacji co wskazana baza. Zgoda i pauza pozostają wiążące.

```powershell
bun run ./scripts/news/metric-reports.ts capture --database DB_FILE --account ACCOUNT_ID --provider PROVIDER_ID --as-of 2026-10-31T00:00:00.000Z
bun run ./scripts/news/metric-reports.ts capture --database DB_FILE --account ACCOUNT_ID --provider PROVIDER_ID --as-of 2026-10-30T00:00:00.000Z --reason late_observations
bun run ./scripts/news/metric-reports.ts verify --database DB_FILE --report REPORT_ID
bun run ./scripts/news/metric-reports.ts export --database DB_FILE --account ACCOUNT_ID --provider PROVIDER_ID --out PUBLIC_PACKAGE_FILE
```

W repozytorium strony:

```powershell
bun run build:metrics --input PUBLIC_PACKAGE_FILE --outdir STAGED_SITE_DIRECTORY
```

Build waliduje format, zakres pól, hashe i ciągłość korekt. Chroni poprzednie
wydania; blokada procesu i trwały dziennik zamiany pozwalają wznowić przerwany build.
Publikacja dotyczy gotowego katalogu wyjściowego, nigdy jego sąsiednich plików
koordynacyjnych. Eksport, build i podgląd nie tworzą daty publikacji.

Po osobno wykonanym i potwierdzonym wdrożeniu operator może zapisać potwierdzenie:

```powershell
bun run ./scripts/news/metric-reports.ts receipt --database DB_FILE --report REPORT_ID --published-at UTC_ISO_TIMESTAMP --site-commit FULL_COMMIT_HASH --build-hash SHA256_OF_VERIFIED_BUILD
```

Ta komenda rejestruje dostarczony dowód operatora; nie wdraża plików i sama nie
sprawdza zdalnego serwera. Błędny format daty/hashu jest odrzucany przed zapisem.
Po zapisie ponowny eksport/build może pokazać potwierdzoną datę. Poprzedni raport
zachowuje identyczne bajty; potwierdzenie jest osobnym zapisem.

## Dowód i ograniczenia

- Niezależny końcowy replay: 101 testów i 1391 asercji, bez porażek w tym zestawie;
  obie kontrole typów przeszły. Wcześniejszy pełny zestaw strony: 117 testów.
  Końcowy build aplikacji i cztery istniejące buildy strony przeszły lokalnie.
- Po odświeżeniu względem `main@9250aa6`: 39 testów backendu / 566 asercji,
  39 testów UI i nawigacji / 202 asercje oraz osobno 4 testy podglądu / 48 asercji
  przeszły. Obie kompilacje aplikacji, kontrola typów i niezależny przegląd
  integracji nowych tras opłacalności z metrykami również przeszły.
- W przeglądarce sprawdzono aplikację przy szerokości 1440: polskie liczby,
  tryb podstawowy i pełny, jasny i ciemny motyw, jawny wybór subskrypcji raportu,
  oryginalne wydanie i korektę tego samego okresu. Znaczniki historycznej pojemności
  mieszczą się w osi po usunięciu nadmiarowego mnożenia przez 100.
- Stronę sprawdzono przy szerokościach 390, 900 i 1440. Skrót trzech metryk,
  historia, szybkość i raport nie poszerzają strony na telefonie. Końcowa korekta
  ogranicza szerokość kolumny grid i zawija długie identyfikatory; jednostki przy
  poprzednim wyniku używają symboli zamiast nazw pól. Delta przeszła dodatkowy
  niezależny przegląd, testy metryk i kontrolę typów.
- Testy metody obejmują jednostki pp, cenę, promocję, brak ceny datowanej, małą
  próbkę, dokładne histogramy, brak kontra zero i porównywalność kohort.
- Testy przechowywania obejmują A → B → A, przerwany zapis, współbieżnych zapisujących,
  niezależne sprawdzanie zamrożonych wejść i brak podmiany nowszego wyniku starszym.
- Test rzeczywistego przygotowania sprawdza przekazanie raportu do API i publicznego
  pakietu, korektę dawnego dnia, odczyt pierwotnej wersji i rozdzielenie kont.
- Sprawdzenie dwóch lat: niezależny test 730 wydań dał 2282 współdzielone segmenty
  i 3,62 MB; najnowszy odczyt otworzył dwa pliki i trwał 2,57 ms na dysku C.
  To mały syntetyczny przypadek, nie benchmark reprezentatywnej instalacji;
  rzeczywiste, zmienne histogramy mogą zwiększać rozmiar.
- Kontrola architektury obejmuje jawne rejestracje tras raportów i onboardingu.
  Ograniczony test obecności `SELECT 1 ... LIMIT 1` przy rozpoznawaniu starszej
  instalacji ma wpis utrzymaniowy w strażniku jednego źródła; nie czyta ani nie sumuje użycia.
- Dwie wcześniejsze porażki `Capacity.test.tsx` odtworzono niezależnie z `ecd9d7a`:
  brak mocka zgody w teście App i timeout oczekiwanego stanu importu. Dwie stare
  niezgodności hashy `main.tsx`/`AppHeader.tsx` są opisane w weryfikacji onboardingu.
  Zaktualizowano wyłącznie hash App dla jawnie zleconego rozszerzenia UI.
- React Doctor nie dał werdyktu: ograniczone uruchomienie nie zwróciło diagnostyki;
  sprawdzono, że jego proces już nie działa. Logi w dozwolonym roboczym katalogu C:
  `react-doctor-metrics/`. Nie jest to wynik PASS.
- Nieznane zakresy dawnych zmian wymagają jawnego, ograniczonego `capture` zamiast
  automatycznego przeliczania całej historii. Dopisanie rzeczywiście późniejszych
  obserwacji nie zmienia dowodu wcześniejszego okresu.
- Zapis metody `metrics-1` i commit są częścią dowodu. Kolejna wersja metody musi
  zachować jej dotychczasowy weryfikator albo umożliwić odtworzenie go ze wskazanego
  commita; stare raporty nie mogą po cichu otrzymać nowego znaczenia.
- Potwierdzono scenariusze na danych syntetycznych. Nie sprawdzano połączeń z
  prawdziwymi kontami, rzeczywistej publikacji ani rozmiaru prywatnej historii autora.

Końcowe identyfikatory commitów oraz działające adresy podglądów podaje wiadomość
przekazująca wdrożenie. Scalanie i publikowanie pozostają oddzielnymi czynnościami.
