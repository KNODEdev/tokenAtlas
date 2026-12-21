# Słownik i zakres podglądu

## Istniejący system

- Paleta: `src/web/tokens.css`, około 35 tokenów koloru na motyw; `--bg`,
  `--surface`, `--band`, `--text`, `--muted`, `--accent`, statusy i dostawcy.
- Skala: `src/web/components/ui.css`, `--s-*`, `--fs-*`, `--fw-*`, `--r-*`,
  `--rule`, fonty IBM Plex Sans / Mono. Bez nowej palety, fontu czy skali.
- Klasy używane w podglądzie: `ui-button`, `is-primary`, `ui-input`, `ui-choice`,
  `ui-toolbar`, `ui-spacer`, `ui-inset`, `ui-pill`, `ui-link-button`, `ui-facts`,
  `ui-fact`, `ui-fact-value`, `ui-fact-note`, `ui-figure`, `ui-table`.
- Przyszła implementacja React: `GhostButton`, `HelpDot`, `Disclosure`,
  `Facts`, `Fact`, `AccountPeriodDrawer`, `Brand` oraz obecne komponenty roster.
- Idiom: wspólny CSS tokenów/prymitywów + stylesheet ekranu. Reguły podglądu
  są zamknięte w `.onboarding-preview`; nie zmieniają komponentów produkcyjnych.
- Kontrakt: papier/atrament, jeden morski akcent, IBM Plex, krótkie etykiety,
  liczby z zachowaną semantyką, brak zagnieżdżonych kart i ozdobnych gradientów.

## Jednostki pracy

Tryb: plan + propozycja ekranów w ramach istniejącego systemu (screen mode).
Makietą jest `preview/index.html`: wprowadzenie, Przegląd i porównanie zakresu.
Świadomy wyjątek dla wprowadzenia: krótkie akapity wyjaśniające dostęp do danych.
Na pulpicie objaśnienia pozostają w szczegółach i dobrowolnym samouczku.

Edycja ograniczona do `docs/design/onboarding-2026-10-30/`.
Nie zmieniamy globalnego CSS, UI aplikacji, launchera, backendu ani danych.
Podgląd używa wspólnych klas bez ich redefiniowania. Lokalny layout ma własną
geometrię kontenera i paneli, wyrażoną przez istniejącą skalę odstępów.
Nie powstał nowy prymityw ani wariant w produkcyjnym systemie.

## Kompozycja po korekcie wizualnej (2026-10-31)

Te same tokeny i klasy `ui-*`; zmieniła się tylko lokalna kompozycja w `preview.css`.

- Pasek prototypu: przerywana linia i `ui-tag` „Prototyp”, przełącznik ekranów stoi na
  tej linii. Wyraźnie poza aplikacją, bez własnego tła.
- Pierwszy start: jedna karta (`--surface`, `--line2`) na papierze, stała stopka akcji,
  trzy kroki jako cienkie linie z numerem. Krok 1 pokazuje te same przykładowe liczby co
  pulpit w `ui-facts`; krok 2 dzieli źródła na „Na tym komputerze” i „Połączenia
  sieciowe · opcjonalne”, każde z `ui-tag` miejsca; zaznaczony wiersz ma `--accent-soft`.
  Krok 3 wymienia te same nazwane etapy, które potem pokazuje pasek stanu.
- Pulpit: nawigacja na `--band` (aktywna pozycja w stylu wciśniętym), subskrypcje na
  papierze, Przegląd na jaśniejszym arkuszu (`--surface`), jak `ui-workspace`.
  Sterowanie panelem stoi w jego nagłówku; ukryty panel zostawia podpisany uchwyt.
- Ostrzeżenie o chmurze: krótka linia z kropką `--warn` na `--warn-soft`, pod faktami.
- Okna szczegółów dopasowują się do treści (do 560 px); listy etapów i przyczyn
  dzielone przerywaną linią.

`preview/tokens-offline.css` jest kopią `src/web/tokens.css` z punktu odniesienia,
z usuniętą linią `@import` Google Fonts. To techniczna kopia dla podglądu offline,
nie nowy zestaw tokenów. `ui.css` pozostaje referencją do pliku źródłowego.
