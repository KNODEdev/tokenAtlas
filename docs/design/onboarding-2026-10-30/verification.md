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
