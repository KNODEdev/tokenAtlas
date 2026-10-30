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

`preview/tokens-offline.css` jest kopią `src/web/tokens.css` z punktu odniesienia,
z usuniętą linią `@import` Google Fonts. To techniczna kopia dla podglądu offline,
nie nowy zestaw tokenów. `ui.css` pozostaje referencją do pliku źródłowego.
