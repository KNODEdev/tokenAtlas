# Weryfikacja planu i podglądu

Data: 2026-10-30. Zakres: wyłącznie `docs/design/onboarding-2026-10-30/`.

## Wykonano lokalnie

- `node --check preview/preview.js`: poprawna składnia.
- Statyczny `design-lint/detect.mjs --json` dla HTML, CSS i JS: `[]`, brak zgłoszeń.
  Nie uruchamiano skanowania URL ani przeglądarki przez ten skrypt.
- Jednorazowa kontrola funkcji renderujących i stanów w Node VM: 26 sprawdzeń,
  wszystkie poprawne. Zakres: brak timera przed potwierdzeniem, przejście kroków,
  demo bez zgody, identyczne fakty w podstawowym/pełnym, schowanie/przywrócenie
  subskrypcji, start/pauza/wznowienie symulacji z zachowaniem postępu, cztery kroki
  samouczka, odrębne szczegóły pracy/chmury, suma przykładowych tokenów i brak odczytu.
- Lokalne referencje HTML istnieją. `tokens-offline.css` jest zgodny ze źródłem
  po usunięciu importu fontów. Prototyp nie zawiera wywołań fetch/XHR/WebSocket/
  EventSource; CSP blokuje połączenia (`connect-src 'none'`).
- Produkcyjne `src/`, skrypty startu, konfiguracja i migracje pozostają bez zmian.

## Niewykonano

Weryfikacja wizualna i interakcje w prawdziwej przeglądarce nie zostały ukończone.
Lokalna kontrola kart była wyłączona w ustawieniach Work; dostęp do okna przez
Computer Use zakończył się blokadą, ponieważ narzędzie nie mogło wystarczająco
pewnie ustalić bieżącego URL. Po tej blokadzie nie wykonywano kolejnych działań
Computer Use ani alternatywnej automatyzacji przeglądarki.

Dlatego nie potwierdzono jeszcze: wyglądu w 1440×900/1920×1080, obu motywów,
rzeczywistego fokusu i Escape, renderowania przy otwarciu przez `file://`,
kontrastu, przepełnień ani dostępności lokalnych fontów IBM Plex.
Kontrola Node VM bada funkcje i przejścia symulacji; nie zastępuje tych prób.

Nie uruchamiano pełnego builda/testów aplikacji ani React Doctor, ponieważ kod
aplikacji i React nie był zmieniany. Nie uruchamiano GitHub Actions, serwera,
launchera, importu, migracji ani kopii bazy danych.

Przed implementacją planu trzeba osobno wykonać kryteria ONB-01–06. Obecny wynik
nie potwierdza prawdziwej ochrony przed pobieraniem, bezpieczeństwa składników,
rzeczywistej pauzy workerów ani rozwiązania alertów Nortona.

## 2026-10-31 · korekta wizualna (Claude Opus 5.5)

Zmienione: `preview/index.html`, `preview/preview.css`, `preview/preview.js`,
opis kompozycji w `vocabulary.md`. Szczegóły: `TMP/claude-visual-20261031/report.md`.

Wykonano: ręczny przegląd skryptu (zagnieżdżenie szablonów, obsługa akcji, timer
uruchamiany wyłącznie przez `accept`/wznowienie, brak fetch/XHR/WebSocket);
sprawdzenie Grep, że każda klasa `preview-*` z HTML/JS ma regułę w `preview.css`;
istnienie `tokens-offline.css`, `preview.css`, `preview.js` i `src/web/components/ui.css`.
CSP i `tokens-offline.css` bez zmian.

Niewykonano: `node --check` i `design-lint/detect.mjs` nie uruchomiły się, bo w tej
sesji każde polecenie powłoki wymagało zatwierdzenia, którego nie dało się uzyskać.
Brak narzędzia przeglądarki, więc nie ma zrzutów ani prób w przeglądarce. Wygląd,
oba motywy, fokus, Escape i przepełnienia w 1440×900/1920×1080 pozostają
niepotwierdzone; obie kontrole statyczne trzeba uruchomić przed akceptacją.

### Kontrola po odbiorze od Claude (Codex, 2026-10-31)

Claude zakończył zlecenie kodem 0. Rodzic sprawdził diff i uzupełnił kontrole,
których kanał Claude nie mógł wykonać:

- `node --check preview/preview.js`: poprawna składnia.
- Statyczny design lint HTML/CSS/JS: początkowo jedno ostrzeżenie o animacji
  szerokości miernika. Usunięto tę animację; ponowny wynik `[]`.
- Node VM: **33 sprawdzenia, wszystkie poprawne**. Kroki i wybór źródeł,
  demo bez startu, podstawowy/pełny z tymi samymi faktami, panel i przywrócenie,
  pauza/wznowienie bez utraty postępu, zakończenie symulacji, cztery wskazówki,
  odrębne szczegóły, brak odczytu, ostrzeżenie tylko dla wybranego źródła lub
  demo, oba przełączenia motywu, lokalne zasoby, niezmienione tokeny i brak API.
- Doprecyzowano „Wybrane źródła sieciowe: N z 3”; liczba oznacza kategorie,
  nie liczbę żądań. Wariant lokalny mówi o wyborze historii, bez ogólnej obietnicy
  braku wszystkich połączeń całej instalacji.

Próba odczytu otwartej karty `file://` przez Computer Use została odrzucona
przez Browser Use URL policy. Nie obchodzono tej blokady. Kontrola wyglądu
w przeglądarce oraz prawdziwego fokusu/klawiatury pozostaje niewykonana.
Próba w Node VM nie zastępuje renderowania ani sprawdzenia układu.
