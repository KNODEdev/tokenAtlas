"use strict";

// All data and work in this file are synthetic. There are no network calls.
const root = document.querySelector("#preview-root");
const dialog = document.querySelector("#detail-dialog");
const preferenceKey = "tokenatlas-onboarding-prototype-v1";
let saved = {};
try { saved = JSON.parse(localStorage.getItem(preferenceKey) || "{}"); } catch { /* File URLs can deny storage. */ }
const state = {
  view: "welcome", step: 0, mode: saved.mode === "full" ? "full" : "basic",
  rail: ["compact", "full", "none"].includes(saved.rail) ? saved.rail : "compact",
  local: true, probes: false, cloud: false, rates: false, accepted: false,
  stage: "demo", progress: 0, tour: -1, more: false,
};
const days = ["Pn", "Wt", "Śr", "Cz", "Pt", "So", "Nd"];
const usage = [1.2, 2.1, 1.8, 3.4, 2.7, 3.6, 3.6];
const projects = [["tokenAtlas", "9,8 mln", 53], ["Sklep internetowy", "4,6 mln", 25], ["Dokumentacja", "4,0 mln", 22]];
let timer = null;
let dialogReturn = null;

function remember() {
  try { localStorage.setItem(preferenceKey, JSON.stringify({ mode: state.mode, rail: state.rail })); } catch { /* In-memory choices still work. */ }
}
function brand() {
  // Geometry reused from src/web/components/brand-mark.ts.
  return `<div class="preview-brand"><svg viewBox="-24 -24 48 48" aria-hidden="true"><rect x="-20" y="-20" width="40" height="40" rx="7" fill="none" stroke="currentColor"/><path d="M-7-19V19M7-19V19M-19-7H19M-19 7H19" stroke="var(--line2)"/><path d="M-12 12L-5 3L3 6L11-9" fill="none" stroke="var(--accent)" stroke-width="2"/><circle cx="11" cy="-9" r="4" fill="var(--accent)"/></svg><span>token<strong>Atlas</strong></span></div>`;
}
function button(label, action, primary = false, extra = "") {
  return `<button class="ui-button${primary ? " is-primary" : ""}" data-action="${action}" ${extra}>${label}</button>`;
}
function choice(label, group, value, selected) {
  return `<button data-${group}="${value}" aria-pressed="${selected === value}">${label}</button>`;
}
function meter(value) {
  return `<div class="preview-meter" aria-hidden="true"><span style="width:${value}%"></span></div>`;
}
function source(key, label, description) {
  return `<label class="preview-source"><input type="checkbox" data-source="${key}" ${state[key] ? "checked" : ""}><span><strong>${label}</strong><small>${description}</small></span></label>`;
}
function welcome() {
  const steps = ["Poznaj aplikację", "Wybierz dostęp", "Potwierdź start"];
  let content;
  if (state.step === 0) {
    content = `<div class="preview-intro"><div><h1>Twoje AI.<br>W zrozumiałych liczbach.</h1><p class="preview-lead">Zobacz wykorzystanie limitów, zużycie i projekty w jednym miejscu.</p><div class="preview-section"><p>Najpierw poznasz zakres działania i wybierzesz dane. Potem zdecydujesz, czy rozpocząć analizę.</p></div></div><div><div class="preview-benefit"><span>%</span><div><h2>Ile limitu mi zostało?</h2><p>Wykorzystanie abonamentów i czas do resetu.</p></div></div><div class="preview-benefit"><span>↗</span><div><h2>Ile używam AI?</h2><p>Zużycie w wybranym okresie i jego zmiany.</p></div></div><div class="preview-benefit"><span>◎</span><div><h2>Na co je przeznaczam?</h2><p>Projekty, w których pracują Twoje modele.</p></div></div></div></div><div class="preview-footer"><span class="preview-fine">Możesz najpierw obejrzeć przykładowy pulpit.</span><div class="ui-spacer"></div>${button("Obejrzyj demo", "demo")}${button("Wybierz dane i dostęp", "next", true)}</div>`;
  } else if (state.step === 1) {
    content = `<h1>Ty wybierasz, do czego mamy dostęp.</h1><p class="preview-lead">Zacznij od lokalnej historii. Pozostałe źródła możesz dołączyć później.</p><div class="preview-intro preview-section"><div>${source("local", "Lokalna historia pracy", "Odczyt wybranych folderów i zachowanie kopii w archiwum. Oryginały mogą zawierać treść rozmów i fragmenty kodu.")}${source("probes", "Limity kont", "Połączenia z wybranymi dostawcami z użyciem dostępnego logowania. Dzięki nim zobaczysz wykorzystanie limitów.")}${source("cloud", "Historia Claude z chmury", "Opcjonalne pobieranie historii z konta Claude. Wymaga dostępu do tego konta.")}${source("rates", "Aktualizacje cenników i kursów", "Połączenia ze źródłami cen i kursów potrzebnymi do aktualnej wyceny.")}</div><div><h2>Co zostaje na komputerze?</h2><p class="preview-section">Archiwum źródeł i lokalna baza wyników. Folder synchronizowany przez inną usługę podlega jej ustawieniom udostępniania.</p><details><summary>Miejsce zapisu i ustawienia</summary><div class="ui-inset">Domyślny folder lokalny. W aplikacji tutaj wybierzesz lokalizację archiwum i bazy.</div></details><details><summary>Co może zostać pobrane?</summary><div class="preview-fine">Składniki potrzebne do uruchomienia programu, np. parser historii. Zgoda na te pobrania musi pojawić się w launcherze przed ich rozpoczęciem. Ten podgląd niczego nie instaluje.</div></details><p class="preview-fine preview-section">To propozycja zakresów. Dokładna lista adresów i składników powstanie w etapie ONB-01.</p></div></div><div class="preview-footer">${button("Wstecz", "back")}<div class="ui-spacer"></div>${button("Sprawdź podsumowanie", "next", true, !state.local && !state.cloud && !state.probes ? "disabled" : "")}</div>`;
  } else {
    const selected = [state.local && "Odczyt lokalnej historii i zapis archiwum.", state.probes && "Pobieranie odczytów limitów wybranych kont.", state.cloud && "Pobieranie historii Claude z chmury.", state.rates && "Aktualizowanie cenników i kursów."].filter(Boolean);
    content = `<h1>Wszystko jasne? Możemy zaczynać.</h1><p class="preview-lead">Po potwierdzeniu aplikacja wykona wybrane operacje:</p><ol class="preview-confirm">${selected.map(item => `<li>${item}</li>`).join("")}<li>Przygotowanie wyników i pokazanie ich na pulpicie.</li></ol><div class="ui-inset">Postęp będzie widoczny. W planowanej aplikacji wstrzymasz pracę i wrócisz do niej później.</div><p class="preview-fine preview-section">W tym podglądzie przycisk uruchamia wyłącznie symulację. Zgoda na dane nie zastępuje wcześniejszej zgody na składniki programu.</p><div class="preview-footer">${button("Zmień wybór", "back")}<div class="ui-spacer"></div>${button("Rozpocznij przygotowanie i analizę", "accept", true)}</div>`;
  }
  return `<section class="preview-welcome">${brand()}<ol class="preview-steps">${steps.map((label, index) => `<li ${index === state.step ? 'aria-current="step"' : ""}>${index + 1}. ${label}</li>`).join("")}</ol>${content}</section>`;
}
function statusText() {
  if (state.stage === "demo") return "Przykładowy pulpit · bez podłączonych danych";
  if (state.stage === "paused") return "Wstrzymano symulację · postęp zachowany";
  if (state.stage === "done") return "Symulacja zakończona · przykładowe wyniki gotowe";
  if (state.progress < 35) return "Symulacja · odczyt wybranej historii";
  if (state.cloud && state.progress < 60) return "Symulacja · pobieranie historii z chmury";
  return "Symulacja · przygotowanie wyników";
}
function limitsAvailable() { return state.stage === "demo" || state.probes; }
function rail() {
  if (state.rail === "none") return "";
  return `<aside class="preview-rail" aria-label="Subskrypcje"><h2>Subskrypcje</h2><div class="ui-choice" aria-label="Rozmiar subskrypcji">${choice("Kompaktowy", "rail", "compact", state.rail)}${choice("Pełny", "rail", "full", state.rail)}</div>${[["Codex", 61, "2 godz. 40 min"], ["Claude", 34, "4 godz. 10 min"]].map(([name, value, reset]) => `<div class="preview-account"><div class="ui-toolbar"><strong>${name}</strong><span class="ui-figure">${limitsAvailable() ? `${value}%` : "Brak odczytu"}</span></div>${limitsAvailable() ? meter(value) : ""}<p>${limitsAvailable() ? `Reset za ${reset}` : "Odczyty limitów są wyłączone"}</p>${state.rail === "full" ? `<div class="preview-rail-extra"><div><span>Konto</span><span>Przykładowe</span></div><div><span>Limit tygodniowy</span><span>${limitsAvailable() ? "28%" : "Brak odczytu"}</span></div><div><span>Źródło limitu</span><span>${limitsAvailable() ? "Dostawca" : "Niepodłączone"}</span></div></div>` : ""}</div>`).join("")}<div class="preview-more">${button("Ukryj subskrypcje", "hide-rail")}</div></aside>`;
}
function facts() {
  return `<div class="ui-facts" id="tour-limits"><dl class="ui-fact"><dt>Wykorzystanie limitu Codex</dt><dd class="ui-fact-value ui-figure">${limitsAvailable() ? "61%" : "Brak odczytu"}</dd><dd class="ui-fact-note">${limitsAvailable() ? "Reset za 2 godz. 40 min" : "Połącz odczyty limitów"}</dd></dl><dl class="ui-fact"><dt>Zużycie w 7 dni</dt><dd class="ui-fact-value ui-figure">18,4 mln</dd><dd class="ui-fact-note">Tokenów · dane przykładowe</dd></dl><dl class="ui-fact"><dt>Aktywne projekty</dt><dd class="ui-fact-value ui-figure">3</dd><dd class="ui-fact-note">W wybranym okresie</dd></dl></div>`;
}
function dashboard() {
  const working = ["running", "paused"].includes(state.stage);
  const nav = ["Przegląd", "Limity", "Zużycie", "Projekty"];
  if (state.mode === "full" || state.more) nav.push("Wartość", "Modele", "Dane");
  return `<header class="preview-app-header">${brand()}<div class="ui-spacer"></div><span class="preview-fine">Widok</span><div class="ui-choice" id="tour-mode" aria-label="Poziom szczegółowości">${choice("Podstawowy", "mode", "basic", state.mode)}${choice("Pełny", "mode", "full", state.mode)}</div>${button("Poznaj pulpit", "tour")}</header><div class="preview-status" aria-live="polite"><strong id="status-text">${statusText()}</strong>${working ? `<progress id="simulation-progress" value="${state.progress}" max="100" aria-label="Symulowany postęp"></progress><span id="simulation-count">${state.progress}%</span>` : ""}<div class="ui-spacer"></div>${working ? button(state.stage === "paused" ? "Wznów" : "Wstrzymaj", "pause") : ""}${button("Szczegóły pracy", "work-details")}</div><div class="preview-shell" data-rail="${state.rail}"><nav class="preview-nav" aria-label="Nawigacja podglądu">${nav.map((label, i) => button(label, i === 0 ? "overview" : "nav-detail", false, `data-label="${label}" ${i === 0 ? 'aria-current="page" aria-pressed="true"' : ""}`)).join("")}${state.mode === "basic" ? `<button class="ui-link-button" data-action="more" aria-expanded="${state.more}">${state.more ? "Mniej analiz" : "Więcej analiz"}</button>` : ""}<div class="preview-nav-note">Prototyp pokazuje Przegląd. Pozostałe ekrany zachowają obecne analizy.</div>${button("Ustawienia", "settings")}</nav>${rail()}<section class="preview-main"><div class="preview-head"><h1>Przegląd</h1><div class="ui-toolbar"><span class="ui-pill">Ostatnie 7 dni</span>${button(state.rail === "none" ? "Pokaż subskrypcje" : "Ustaw panel", state.rail === "none" ? "show-rail" : "panel")}</div></div>${facts()}<div class="preview-split"><section id="tour-usage"><h2>Jak zmienia się zużycie?</h2><div class="preview-chart" role="img" aria-label="Przykładowe zużycie od poniedziałku do niedzieli: 1,2; 2,1; 1,8; 3,4; 2,7; 3,6; 3,6 mln tokenów.">${usage.map((value, index) => `<div class="preview-bar-column"><span class="preview-bar" style="height:${value / 4 * 80}%" title="${days[index]}: ${value} mln tokenów"></span><span>${days[index]}</span></div>`).join("")}</div><div class="preview-more">${button("Szczegóły zużycia", "usage-details")}</div></section><section id="tour-projects"><h2>Na jakie projekty?</h2>${projects.map(([name, value, share]) => `<div class="preview-project"><span>${name}</span><strong>${value}</strong>${meter(share)}</div>`).join("")}<div class="preview-more">${button("Szczegóły projektów", "project-details")}</div></section></div><div class="preview-notice"><span class="preview-warning">Przykład: historia Claude jest niepełna</span><div class="ui-spacer"></div><button class="ui-link-button" data-action="cloud-details">Sprawdź przyczynę</button></div>${state.mode === "full" ? `<section class="preview-full"><div class="ui-toolbar"><h2>Dodatkowe analizy</h2><div class="ui-spacer"></div><span class="preview-fine">Propozycja zakresu widoku pełnego</span></div><div class="ui-facts"><dl class="ui-fact"><dt>Ekwiwalent API</dt><dd class="ui-fact-value ui-figure">124,30 USD</dd><dd class="ui-fact-note">Wycena użycia · to nie płatność</dd></dl><dl class="ui-fact"><dt>Zapłacono za abonament</dt><dd class="ui-fact-value">Brak danych</dd><dd class="ui-fact-note">Wymaga historii płatności</dd></dl><dl class="ui-fact"><dt>Prędkość / czas odpowiedzi</dt><dd class="ui-fact-value">W szczegółach</dd><dd class="ui-fact-note">Zachowane istniejące analizy</dd></dl></div><div class="preview-more">${button("Zakres pełnego widoku", "full-details")}</div></section>` : ""}</section></div>${tour()}`;
}
function tour() {
  if (state.tour < 0) return "";
  const lessons = [["Limity i reset", "Tutaj widzisz zużycie limitu oraz czas do resetu. Brak odczytu jest nazwany wprost."], ["Zużycie w czasie", "Jeden wykres pokazuje rytm pracy. Szczegóły otwierają obecne analizy tokenów i modeli."], ["Twoje projekty", "Najważniejsze projekty są na wierzchu. Z tego miejsca przejdziesz do dokładnego zestawienia."], ["Dostosuj ilość informacji", "Przełącz widok na pełny, gdy potrzebujesz kolejnych analiz. Panel subskrypcji możesz niezależnie rozwinąć lub ukryć."]];
  return `<aside class="preview-tour" aria-label="Samouczek" aria-live="polite"><span class="preview-fine">${state.tour + 1} z 4</span><h2>${lessons[state.tour][0]}</h2><p>${lessons[state.tour][1]}</p><div class="ui-toolbar">${button("Pomiń", "tour-close")}<div class="ui-spacer"></div>${state.tour > 0 ? button("Wstecz", "tour-back") : ""}${button(state.tour === 3 ? "Gotowe" : "Dalej", "tour-next", true)}</div></aside>`;
}
function compare() {
  const rows = [
    ["Pierwsze uruchomienie", "Przygotowanie składników w launcherze, potem wybór folderów.", "Wyjaśnienie przed pobraniem; osobny wybór źródeł przed analizą."],
    ["Pierwszy pulpit", "Pełna ilość informacji i analiz.", "Limity, zużycie i projekty. Pozostałe informacje odsłaniane na żądanie."],
    ["Subskrypcje", "Gęstość dobierana według szerokości okna.", "Kompaktowy / pełny / ukryty, z zapamiętaniem wyboru."],
    ["Postęp", "Zbiorczy pasek i szczegółowy panel zadań.", "Nazwany etap, rzeczywisty postęp i kontrola wstrzymania."],
    ["Szczegóły problemu", "Ogólny panel oraz osobna pomoc o chmurze.", "Kliknięcie ostrzeżenia otwiera konkretne konto, przyczynę i działanie."],
    ["Nauka obsługi", "Odkrywanie opcji i HelpDots.", "Cztery dobrowolne wskazówki, dostępne także później."],
    ["Obecni użytkownicy", "Zapisane ustawienia i pełny interfejs.", "Dotychczasowy układ zachowany; nowy widok wybierany dobrowolnie."],
  ];
  return `<section class="preview-compare"><h1>Mniej na początku. Pełna analityka w zasięgu.</h1><p class="preview-lead">Porównanie zakresu z gałęzią main, punkt odniesienia d3e8a3b.</p><table class="preview-table"><thead><tr><th scope="col">Obszar</th><th scope="col">Obecny stan w źródłach</th><th scope="col">Proponowana zmiana</th></tr></thead><tbody>${rows.map(row => `<tr>${row.map(value => `<td>${value}</td>`).join("")}</tr>`).join("")}</tbody></table><div class="preview-section"><h2>Kolejność wdrożenia</h2><p class="preview-section">Dostęp i zgoda → kontrola pracy → panele → podstawowy pulpit → samouczek.</p><p class="preview-fine preview-section">Podgląd nie zmienia aplikacji. Pobieranie, pauza i obliczenia są symulowane; rzeczywiste bramki i zapis postępu wymagają implementacji oraz testów.</p></div><div class="preview-footer"><a class="ui-button" href="../README.md">Pełny plan i kryteria odbioru</a><div class="ui-spacer"></div>${button("Obejrzyj pulpit", "demo", true)}</div></section>`;
}
function render(focus = false) {
  root.innerHTML = state.view === "welcome" ? welcome() : state.view === "compare" ? compare() : dashboard();
  document.querySelectorAll("[data-view]").forEach(node => node.setAttribute("aria-pressed", String(node.dataset.view === state.view)));
  if (state.view === "dashboard" && state.tour >= 0) {
    const target = document.querySelector(["#tour-limits", "#tour-usage", "#tour-projects", "#tour-mode"][state.tour]);
    target?.classList.add("preview-tour-focus");
    if (focus) document.querySelector('.preview-tour button[data-action="tour-next"]')?.focus();
  } else if (focus) {
    const heading = root.querySelector("h1");
    heading?.setAttribute("tabindex", "-1");
    heading?.focus({ preventScroll: true });
  }
}
function openDetails(title, html) {
  dialogReturn = document.activeElement;
  document.querySelector("#detail-title").textContent = title;
  document.querySelector("#detail-content").innerHTML = html;
  dialog.showModal();
}
function startTimer() {
  clearInterval(timer);
  timer = setInterval(() => {
    if (state.stage !== "running") return;
    state.progress = Math.min(100, state.progress + 2);
    if (state.progress === 100) {
      state.stage = "done";
      clearInterval(timer);
      render();
      return;
    }
    const progress = document.querySelector("#simulation-progress");
    if (progress) progress.value = state.progress;
    const count = document.querySelector("#simulation-count");
    if (count) count.textContent = `${state.progress}%`;
    const text = document.querySelector("#status-text");
    if (text) text.textContent = statusText();
  }, 1000);
}
const details = {
  "work-details": () => ["Szczegóły pracy", `<p>${statusText()}.</p><p class="preview-fine">Postęp symulacji: ${state.progress}%. Panel dopasowuje się do treści. W aplikacji pojawią się tu rzeczywiste zadania i liczniki.</p>`],
  "cloud-details": () => ["Claude · brak części historii", "<p><strong>Przykładowa przyczyna:</strong> sesja logowania do konta wygasła.</p><p><strong>Wpływ:</strong> nowych sesji z chmury może brakować w zużyciu i projektach. Wcześniej zapisane wyniki pozostają dostępne.</p><p><strong>Następny krok:</strong> ponownie zaloguj wskazane konto w oficjalnym Claude Code, a potem ponów import.</p><p class='preview-fine'>To przykładowy stan do oceny komunikatu. Podgląd nie sprawdza Twojego konta.</p>"],
  "usage-details": () => ["Zużycie · ostatnie 7 dni", `<table class="preview-table"><thead><tr><th>Dzień</th><th>Tokeny</th></tr></thead><tbody>${usage.map((value, index) => `<tr><td>${days[index]}</td><td>${value.toLocaleString("pl-PL")} mln</td></tr>`).join("")}</tbody></table><p class="preview-fine preview-section">Suma: 18,4 mln. Wszystkie liczby są przykładowe.</p>`],
  "project-details": () => ["Projekty · ostatnie 7 dni", `<table class="preview-table"><thead><tr><th>Projekt</th><th>Tokeny</th></tr></thead><tbody>${projects.map(([name, value]) => `<tr><td>${name}</td><td>${value}</td></tr>`).join("")}</tbody></table>`],
  "full-details": () => ["Zakres widoku pełnego", "<p>Obecne analizy limitów, wartości, modeli, szybkości, historii i jakości danych pozostają dostępne.</p><p>Podstawowy i pełny korzystają z tych samych wyników. Zmiana widoku nie rozpoczyna kolejnych obliczeń.</p><p class='preview-fine'>Pełny pulpit w prototypie ilustruje odsłanianie szczegółów. Aktualny interfejs otwiera przycisk „Obecna aplikacja”.</p>"],
};
document.addEventListener("change", event => {
  const key = event.target.dataset?.source;
  if (["local", "probes", "cloud", "rates"].includes(key)) {
    state[key] = event.target.checked;
    const next = root.querySelector('[data-action="next"]');
    if (next) next.disabled = !state.local && !state.cloud && !state.probes;
  }
});
document.addEventListener("click", event => {
  const target = event.target.closest("button");
  if (!target || target.disabled) return;
  const { action, view, mode, rail: railMode } = target.dataset;
  if (view) { state.view = view; state.tour = -1; render(true); return; }
  if (mode) { state.mode = mode; remember(); render(true); return; }
  if (railMode) { state.rail = railMode; remember(); render(true); return; }
  if (details[action]) { openDetails(...details[action]()); return; }
  switch (action) {
    case "theme": {
      const light = document.documentElement.dataset.theme !== "light";
      document.documentElement.dataset.theme = light ? "light" : "dark";
      target.textContent = light ? "Ciemny motyw" : "Jasny motyw";
      return;
    }
    case "next": state.step = Math.min(2, state.step + 1); break;
    case "back": state.step = Math.max(0, state.step - 1); break;
    case "demo": state.view = "dashboard"; state.tour = -1; break;
    case "accept":
      state.accepted = true; state.view = "dashboard"; state.stage = "running";
      state.progress = 0; state.tour = -1; startTimer(); break;
    case "pause":
      state.stage = state.stage === "paused" ? "running" : "paused";
      if (state.stage === "running") startTimer(); else clearInterval(timer);
      break;
    case "hide-rail": state.rail = "none"; remember(); break;
    case "show-rail": state.rail = "compact"; remember(); break;
    case "panel":
      openDetails("Panel subskrypcji", `<p>Wybierz ilość informacji. Ukryty panel przywrócisz przyciskiem „Pokaż subskrypcje”.</p><div class="ui-toolbar preview-section">${button("Kompaktowy", "dialog-compact")}${button("Pełny", "dialog-full")}${button("Ukryty", "dialog-none")}</div>`); return;
    case "dialog-compact": case "dialog-full": case "dialog-none":
      state.rail = action.replace("dialog-", ""); remember(); dialog.close(); break;
    case "more": state.more = !state.more; break;
    case "tour": state.tour = 0; break;
    case "tour-back": state.tour = Math.max(0, state.tour - 1); break;
    case "tour-next": state.tour = state.tour === 3 ? -1 : state.tour + 1; break;
    case "tour-close": state.tour = -1; break;
    case "close-dialog": dialog.close(); return;
    case "settings":
      openDetails("Ustawienia", `<p>W aplikacji zachowujemy obecne ustawienia kont, danych i rozliczeń. Tutaj możesz wrócić do wyboru zakresu w prototypie.</p><div class="preview-section">${button("Otwórz wybór danych", "edit-sources")}</div>`); return;
    case "edit-sources":
      dialog.close(); clearInterval(timer); state.stage = "demo"; state.accepted = false;
      state.progress = 0; state.view = "welcome"; state.step = 1; break;
    case "nav-detail":
      openDetails(target.dataset.label, "<p>Ten ekran zachowa obecne analizy i wspólny zakres danych. Prototyp obejmuje pierwszy start i Przegląd.</p><p>Aktualną wersję możesz obejrzeć przez „Obecna aplikacja” w górnym pasku.</p>"); return;
    case "overview": break;
    default: return;
  }
  render(true);
});
dialog.addEventListener("close", () => { if (dialogReturn?.isConnected) dialogReturn.focus(); });
dialog.addEventListener("click", event => {
  if (event.target !== dialog) return;
  const box = dialog.getBoundingClientRect();
  if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dialog.close();
});
render();
