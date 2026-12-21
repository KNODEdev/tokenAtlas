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
const accounts = [
  { name: "Codex", tone: "codex", value: 61, week: 28, reset: "2 godz. 40 min" },
  { name: "Claude", tone: "claude", value: 34, week: 22, reset: "4 godz. 10 min" },
];
// One list feeds the source choice, the confirmation and the named progress stages.
const sources = [
  { key: "local", net: false, label: "Lokalna historia pracy", where: "Bez sieci", work: "Odczyt lokalnej historii",
    note: "Odczyt wybranych folderów i kopia w archiwum. Oryginały mogą zawierać treść rozmów i fragmenty kodu." },
  { key: "probes", net: true, label: "Limity kont", where: "Dostawcy", work: "Odczyt limitów kont",
    note: "Odczyt wykorzystania limitów u wybranych dostawców przez dostępne logowanie.", skipped: "pulpit pokaże „Brak odczytu”" },
  { key: "cloud", net: true, label: "Historia Claude z chmury", where: "Konto Claude", work: "Pobieranie historii z chmury",
    note: "Pobieranie sesji z konta Claude. Wymaga dostępu do tego konta.", skipped: "tylko sesje zapisane lokalnie" },
  { key: "rates", net: true, label: "Cenniki i kursy walut", where: "Źródła cen", work: "Aktualizacja cenników i kursów",
    note: "Ceny i kursy potrzebne do aktualnej wyceny ekwiwalentu API." },
];
const lessons = [
  ["#tour-limits", "Limity i reset", "Tutaj widzisz zużycie limitu oraz czas do resetu. Brak odczytu jest nazwany wprost."],
  ["#tour-usage", "Zużycie w czasie", "Jeden wykres pokazuje rytm pracy. Szczegóły otwierają obecne analizy tokenów i modeli."],
  ["#tour-projects", "Twoje projekty", "Najważniejsze projekty są na wierzchu. Z tego miejsca przejdziesz do dokładnego zestawienia."],
  ["#tour-mode", "Dostosuj ilość informacji", "Przełącz widok na pełny, gdy potrzebujesz kolejnych analiz. Panel subskrypcji niezależnie rozwiniesz lub ukryjesz."],
];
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
function link(label, action, extra = "") {
  return `<button class="ui-link-button" data-action="${action}" ${extra}>${label}</button>`;
}
function choice(label, group, value, selected) {
  return `<button data-${group}="${value}" aria-pressed="${selected === value}">${label}</button>`;
}
function meter(value, extra = "") {
  return `<div class="preview-meter" aria-hidden="true" ${extra}><span style="width:${value}%"></span></div>`;
}
function canStart() { return state.local || state.cloud || state.probes; }
function stages() { return [...sources.filter(item => state[item.key]).map(item => item.work), "Przygotowanie wyników"]; }
function stageIndex() { const count = stages().length; return Math.min(count - 1, Math.floor(state.progress / 100 * count)); }
function selectionSummary() {
  if (!canStart()) return "Wybierz co najmniej jedno źródło danych.";
  const network = sources.filter(item => item.net && state[item.key]).length;
  return network ? `Wybrane źródła sieciowe: ${network} z 3` : "Wybrano tylko lokalną historię";
}

function source(item) {
  return `<label class="preview-source"><input type="checkbox" data-source="${item.key}" ${state[item.key] ? "checked" : ""}><span><strong>${item.label}</strong><small>${item.note}</small></span><span class="ui-tag">${item.where}</span></label>`;
}
function welcomeStep() {
  if (state.step === 0) {
    return {
      body: `<p class="preview-eyebrow">Pierwsze uruchomienie</p><h1 id="welcome-title">Twoje AI w zrozumiałych liczbach.</h1><p class="preview-lead">Limity abonamentów, zużycie i projekty w jednym miejscu. Obliczenia odbywają się na Twoim komputerze.</p><div class="preview-promise"><p class="preview-eyebrow">Na pulpicie od razu zobaczysz <span class="ui-tag">przykład</span></p><div class="ui-facts"><dl class="ui-fact"><dt>Ile limitu już zużyto?</dt><dd class="ui-fact-value ui-figure">61%</dd><dd class="ui-fact-note">Codex · reset za 2 godz. 40 min</dd></dl><dl class="ui-fact"><dt>Ile używam AI?</dt><dd class="ui-fact-value ui-figure">18,4 mln</dd><dd class="ui-fact-note">Tokenów w ostatnich 7 dniach</dd></dl><dl class="ui-fact"><dt>Na co idą tokeny?</dt><dd class="ui-fact-value ui-figure">3 projekty</dd><dd class="ui-fact-note">Najwięcej: tokenAtlas, 53%</dd></dl></div></div><p class="preview-reassure">Najpierw wybierzesz źródła danych. Analiza zacznie się dopiero po Twoim potwierdzeniu.</p>`,
      footer: `${link("Obejrzyj przykładowy pulpit", "demo")}<div class="ui-spacer"></div>${button("Dalej: wybór danych", "next", true)}`,
    };
  }
  if (state.step === 1) {
    return {
      body: `<p class="preview-eyebrow">Źródła danych</p><h1 id="welcome-title">Ty decydujesz, z czego korzystamy.</h1><p class="preview-lead">Wystarczy lokalna historia. Połączenia sieciowe są opcjonalne; dodasz je teraz albo później w Ustawieniach.</p><div class="preview-columns"><div><fieldset class="preview-source-group"><legend>Na tym komputerze</legend>${source(sources[0])}</fieldset><fieldset class="preview-source-group"><legend>Połączenia sieciowe <span>· opcjonalne</span></legend>${sources.slice(1).map(source).join("")}</fieldset></div><aside class="preview-aside" aria-labelledby="storage-title"><h2 id="storage-title">Co zostaje na komputerze</h2><p>Archiwum źródeł i lokalna baza wyników.</p><p class="preview-fine">Folder synchronizowany przez inną usługę podlega jej ustawieniom udostępniania.</p><details><summary>Miejsce zapisu</summary><p class="preview-fine">Domyślny folder lokalny. W aplikacji tutaj wybierzesz lokalizację archiwum i bazy.</p></details><details><summary>Co może zostać pobrane?</summary><p class="preview-fine">Składniki potrzebne do uruchomienia programu, np. parser historii. Zgoda na te pobrania musi pojawić się w launcherze przed ich rozpoczęciem. Ten podgląd niczego nie instaluje.</p></details><p class="preview-fine">To propozycja zakresów. Dokładna lista adresów i składników powstanie w etapie ONB-01.</p></aside></div>`,
      footer: `${button("Wstecz", "back")}<div class="ui-spacer"></div><span class="preview-fine" id="selection-summary" aria-live="polite">${selectionSummary()}</span>${button("Dalej: podsumowanie", "next", true, canStart() ? "" : "disabled")}`,
    };
  }
  const skipped = sources.filter(item => !state[item.key]);
  return {
    body: `<p class="preview-eyebrow">Podsumowanie</p><h1 id="welcome-title">Sprawdź zakres i rozpocznij.</h1><p class="preview-lead">Po potwierdzeniu aplikacja wykona tylko te kroki, w tej kolejności.</p><div class="preview-columns"><section aria-labelledby="plan-title"><h2 id="plan-title">Zostanie wykonane</h2><ol class="preview-plan">${stages().map(item => `<li>${item}</li>`).join("")}</ol></section><aside class="preview-aside" aria-labelledby="skipped-title"><h2 id="skipped-title">Pominięte</h2>${skipped.length ? `<ul class="preview-skipped">${skipped.map(item => `<li>${item.label}${item.skipped ? `<small>${item.skipped}</small>` : ""}</li>`).join("")}</ul>` : `<p class="preview-fine">Nic. Wybrano wszystkie źródła.</p>`}<h2>W trakcie pracy</h2><p>Bieżący etap i postęp widać na pasku stanu. W planowanej aplikacji wstrzymasz pracę i wrócisz do niej później.</p><p class="preview-fine">Zgoda na dane nie zastępuje wcześniejszej zgody na składniki programu.</p></aside></div>`,
    footer: `${button("Zmień wybór", "back")}<div class="ui-spacer"></div><span class="preview-fine">W podglądzie uruchamia to wyłącznie symulację.</span>${button("Rozpocznij analizę", "accept", true)}`,
  };
}
function welcome() {
  const steps = ["Poznaj", "Wybierz dane", "Potwierdź"];
  const { body, footer } = welcomeStep();
  return `<section class="preview-welcome" data-step="${state.step}" aria-labelledby="welcome-title"><div class="preview-welcome-head">${brand()}<ol class="preview-steps" aria-label="Kroki pierwszego uruchomienia">${steps.map((label, index) => `<li class="${index < state.step ? "is-done" : ""}" ${index === state.step ? 'aria-current="step"' : ""}><span>${index + 1}</span>${label}</li>`).join("")}</ol></div><div class="preview-welcome-body">${body}</div><footer class="preview-welcome-footer">${footer}</footer></section>`;
}

function statusText() {
  if (state.stage === "demo") return "Przykładowy pulpit · bez podłączonych danych";
  if (state.stage === "done") return "Symulacja zakończona · przykładowe wyniki gotowe";
  const list = stages();
  const index = stageIndex();
  if (state.stage === "paused") return `Wstrzymano · ${list[index]} · postęp zachowany`;
  return `Symulacja · etap ${index + 1} z ${list.length}: ${list[index]}`;
}
function limitsAvailable() { return state.stage === "demo" || state.probes; }
function statusBar() {
  const working = ["running", "paused"].includes(state.stage);
  return `<div class="preview-status"><span class="preview-status-dot is-${state.stage}" aria-hidden="true"></span><span id="status-text" aria-live="polite">${statusText()}</span>${working ? `${meter(state.progress, 'id="simulation-progress"')}<span class="ui-figure" id="simulation-count" role="progressbar" aria-label="Symulowany postęp" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${state.progress}">${state.progress}%</span>` : ""}<div class="ui-spacer"></div>${working ? button(state.stage === "paused" ? "Wznów" : "Wstrzymaj", "pause") : ""}${state.stage === "demo" ? button("Wybierz źródła danych", "edit-sources") : ""}${link("Szczegóły pracy", "work-details")}</div>`;
}
function navigation() {
  const item = label => `<button class="preview-nav-item" data-action="${label === "Przegląd" ? "overview" : "nav-detail"}" data-label="${label}" ${label === "Przegląd" ? 'aria-current="page"' : ""}>${label}</button>`;
  const extra = state.mode === "full" || state.more;
  return `<nav class="preview-nav" aria-label="Ekrany aplikacji">${["Przegląd", "Limity", "Zużycie", "Projekty"].map(item).join("")}${extra ? `<p class="preview-nav-group">Analizy</p>${["Wartość", "Modele", "Dane"].map(item).join("")}` : ""}${state.mode === "basic" ? link(state.more ? "Mniej analiz" : "Więcej analiz", "more", `aria-expanded="${state.more}"`) : ""}<div class="ui-spacer"></div><p class="preview-nav-note">Prototyp obejmuje Przegląd. Pozostałe ekrany zachowają obecne analizy.</p>${item("Ustawienia").replace('data-action="nav-detail"', 'data-action="settings"')}</nav>`;
}
function account(item) {
  const available = limitsAvailable();
  const extra = state.rail === "full" ? `<dl class="preview-account-extra"><div><dt>Limit tygodniowy</dt><dd>${available ? `<span class="ui-figure">${item.week}%</span>` : '<span class="ui-missing">Brak odczytu</span>'}</dd></div><div><dt>Konto</dt><dd>Przykładowe</dd></div><div><dt>Źródło odczytu</dt><dd>${available ? "Dostawca" : '<span class="ui-missing">Niepodłączone</span>'}</dd></div></dl>` : "";
  return `<div class="preview-account"><div class="preview-account-head"><i class="preview-dot is-${item.tone}" aria-hidden="true"></i><strong>${item.name}</strong>${available ? `<span class="ui-figure">${item.value}%</span>` : '<span class="ui-missing">Brak odczytu</span>'}</div>${available ? meter(item.value) : ""}<p>${available ? `Reset za ${item.reset}` : "Odczyt limitów wyłączony"}</p>${extra}</div>`;
}
function rail() {
  if (state.rail === "none") {
    return `<div class="preview-rail-handle"><button data-action="show-rail" aria-label="Pokaż panel subskrypcji"><span aria-hidden="true">»</span><span>Subskrypcje</span></button></div>`;
  }
  return `<aside class="preview-rail" aria-labelledby="rail-title"><div class="preview-rail-head"><h2 id="rail-title">Subskrypcje</h2><div class="ui-spacer"></div>${link("Ukryj «", "hide-rail", 'aria-label="Ukryj panel subskrypcji"')}</div><div class="ui-choice" role="group" aria-label="Ilość informacji w panelu">${choice("Kompaktowy", "rail", "compact", state.rail)}${choice("Pełny", "rail", "full", state.rail)}</div>${accounts.map(account).join("")}${limitsAvailable() ? "" : '<p class="preview-fine">Odczyty limitów włączysz w Ustawieniach.</p>'}</aside>`;
}
function facts() {
  const available = limitsAvailable();
  return `<div class="ui-facts" id="tour-limits"><dl class="ui-fact"><dt>Wykorzystanie limitu Codex</dt><dd class="ui-fact-value ui-figure">${available ? "61%" : '<span class="ui-missing">Brak odczytu</span>'}</dd><dd class="ui-fact-note">${available ? "Reset za 2 godz. 40 min" : "Odczyty limitów są wyłączone"}</dd></dl><dl class="ui-fact"><dt>Zużycie w 7 dni</dt><dd class="ui-fact-value ui-figure">18,4 mln</dd><dd class="ui-fact-note">Tokenów · dane przykładowe</dd></dl><dl class="ui-fact"><dt>Aktywne projekty</dt><dd class="ui-fact-value ui-figure">3</dd><dd class="ui-fact-note">W wybranym okresie</dd></dl></div>`;
}
function overview() {
  // The sample cloud problem only appears when cloud history is part of the scope.
  const notice = state.stage === "demo" || state.cloud
    ? `<div class="preview-notice"><span class="preview-dot is-warn" aria-hidden="true"></span><span>Historia Claude z chmury jest niepełna <span class="preview-fine">· przykład</span></span>${link("Sprawdź przyczynę", "cloud-details")}</div>` : "";
  const chart = usage.map((value, index) => `<div class="preview-bar-column"><span class="ui-figure">${value.toLocaleString("pl-PL")}</span><span class="preview-bar" style="height:${value / 4 * 78}%"></span><span>${days[index]}</span></div>`).join("");
  const full = state.mode === "full" ? `<section class="preview-full" aria-labelledby="full-title"><div class="preview-panel-head"><h2 id="full-title">Wartość i modele</h2><span class="ui-tag">widok pełny</span><div class="ui-spacer"></div>${link("Zakres pełnego widoku", "full-details")}</div><div class="ui-facts"><dl class="ui-fact"><dt>Ekwiwalent API</dt><dd class="ui-fact-value ui-figure">124,30 USD</dd><dd class="ui-fact-note">Wycena użycia · to nie płatność</dd></dl><dl class="ui-fact"><dt>Zapłacono za abonament</dt><dd class="ui-fact-value"><span class="ui-missing">Brak danych</span></dd><dd class="ui-fact-note">Wymaga historii płatności</dd></dl><dl class="ui-fact"><dt>Modele w użyciu</dt><dd class="ui-fact-value ui-figure">4</dd><dd class="ui-fact-note">Szczegóły na ekranie Modele</dd></dl></div></section>` : "";
  return `<section class="preview-main" aria-labelledby="overview-title"><div class="preview-head"><div><p class="preview-eyebrow">${state.stage === "demo" ? "Dane przykładowe" : "Wyniki symulacji · dane przykładowe"}</p><h1 id="overview-title">Przegląd</h1></div><div class="ui-spacer"></div><span class="ui-pill is-neutral">Ostatnie 7 dni</span></div>${facts()}${notice}<div class="preview-split"><section id="tour-usage" aria-labelledby="usage-title"><div class="preview-panel-head"><h2 id="usage-title">Zużycie dzienne</h2><span class="preview-fine">mln tokenów</span><div class="ui-spacer"></div>${link("Szczegóły zużycia", "usage-details")}</div><div class="preview-chart" role="img" aria-label="Przykładowe zużycie od poniedziałku do niedzieli: 1,2; 2,1; 1,8; 3,4; 2,7; 3,6; 3,6 mln tokenów.">${chart}</div></section><section id="tour-projects" aria-labelledby="projects-title"><div class="preview-panel-head"><h2 id="projects-title">Projekty</h2><div class="ui-spacer"></div>${link("Szczegóły projektów", "project-details")}</div>${projects.map(([name, value, share]) => `<div class="preview-project"><span>${name}</span><span class="ui-figure">${value}</span><span class="preview-fine">${share}%</span>${meter(share)}</div>`).join("")}</section></div>${full}</section>`;
}
function dashboard() {
  return `<header class="preview-app-header">${brand()}<div class="ui-spacer"></div><div class="preview-mode" id="tour-mode"><span class="preview-fine" id="mode-label">Widok</span><div class="ui-choice" role="group" aria-labelledby="mode-label">${choice("Podstawowy", "mode", "basic", state.mode)}${choice("Pełny", "mode", "full", state.mode)}</div></div>${button("Poznaj pulpit", "tour")}</header>${statusBar()}<div class="preview-shell" data-rail="${state.rail}">${navigation()}${rail()}${overview()}</div>${tour()}`;
}
function tour() {
  if (state.tour < 0) return "";
  const [, title, text] = lessons[state.tour];
  return `<aside class="preview-tour" aria-labelledby="tour-title" aria-live="polite"><p class="preview-eyebrow">Wskazówka ${state.tour + 1} z ${lessons.length}</p><h2 id="tour-title">${title}</h2><p>${text}</p><div class="ui-toolbar">${link("Pomiń", "tour-close")}<div class="ui-spacer"></div>${state.tour > 0 ? button("Wstecz", "tour-back") : ""}${button(state.tour === lessons.length - 1 ? "Gotowe" : "Dalej", "tour-next", true)}</div></aside>`;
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
  const sequence = ["Dostęp i zgoda", "Kontrola pracy", "Panele", "Podstawowy pulpit", "Samouczek"];
  return `<section class="preview-compare" aria-labelledby="compare-title"><p class="preview-eyebrow">Porównanie z gałęzią main · punkt odniesienia d3e8a3b</p><h1 id="compare-title">Mniej na początku. Pełna analityka w zasięgu.</h1><table class="preview-table preview-compare-table"><thead><tr><th scope="col">Obszar</th><th scope="col">Obecny stan w źródłach</th><th scope="col">Proponowana zmiana</th></tr></thead><tbody>${rows.map(([area, now, next]) => `<tr><th scope="row">${area}</th><td>${now}</td><td>${next}</td></tr>`).join("")}</tbody></table><section class="preview-sequence-block" aria-labelledby="sequence-title"><h2 id="sequence-title">Kolejność wdrożenia</h2><ol class="preview-sequence">${sequence.map(item => `<li>${item}</li>`).join("")}</ol><p class="preview-fine">Podgląd nie zmienia aplikacji. Pobieranie, pauza i obliczenia są symulowane; rzeczywiste bramki i zapis postępu wymagają implementacji oraz testów.</p></section><div class="preview-compare-footer"><a class="ui-link-button" href="../README.md">Pełny plan i kryteria odbioru</a><div class="ui-spacer"></div>${button("Obejrzyj pulpit", "demo", true)}</div></section>`;
}

function render(focus = false) {
  root.innerHTML = state.view === "welcome" ? welcome() : state.view === "compare" ? compare() : dashboard();
  root.dataset.view = state.view;
  document.querySelectorAll("[data-view]").forEach(node => node.setAttribute("aria-pressed", String(node.dataset.view === state.view)));
  if (state.view === "dashboard" && state.tour >= 0) {
    const target = document.querySelector(lessons[state.tour][0]);
    target?.classList.add("preview-tour-focus");
    target?.scrollIntoView({ block: "nearest" });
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
    const bar = document.querySelector("#simulation-progress > span");
    if (bar) bar.style.width = `${state.progress}%`;
    const count = document.querySelector("#simulation-count");
    if (count) { count.textContent = `${state.progress}%`; count.setAttribute("aria-valuenow", String(state.progress)); }
    const text = document.querySelector("#status-text");
    if (text && text.textContent !== statusText()) text.textContent = statusText();
  }, 1000);
}
function workDetails() {
  if (state.stage === "demo") {
    return `<p>Nie trwa żadna praca. Pulpit pokazuje dane przykładowe, bez podłączonych źródeł.</p><p class="preview-fine">Po wyborze źródeł i potwierdzeniu startu zobaczysz tu etapy i postęp.</p>`;
  }
  const current = stageIndex();
  const rows = stages().map((name, index) => {
    const done = state.stage === "done" || index < current;
    const label = done ? "Gotowe" : index === current ? (state.stage === "paused" ? "Wstrzymane" : "W toku") : "Oczekuje";
    return `<li class="${done ? "is-done" : index === current ? "is-current" : ""}"><span>${name}</span><span>${label}</span></li>`;
  }).join("");
  return `<p>${statusText()}.</p><ol class="preview-stage-list">${rows}</ol><p class="preview-fine">Postęp symulacji: ${state.progress}%, stan z chwili otwarcia. W aplikacji pojawią się tu rzeczywiste zadania i liczniki.</p>`;
}
const details = {
  "work-details": () => ["Szczegóły pracy", workDetails()],
  "cloud-details": () => ["Claude · brak części historii", `<dl class="preview-detail-list"><div><dt>Konto</dt><dd>Claude · przykładowe</dd></div><div><dt>Przyczyna</dt><dd>Sesja logowania do konta wygasła.</dd></div><div><dt>Wpływ</dt><dd>W zużyciu i projektach może brakować nowych sesji z chmury. Wcześniej zapisane wyniki pozostają dostępne.</dd></div><div><dt>Co zrobić</dt><dd>Zaloguj ponownie wskazane konto w oficjalnym Claude Code, a potem ponów import.</dd></div></dl><p class="preview-fine">To przykładowy stan do oceny komunikatu. Podgląd nie sprawdza Twojego konta.</p>`],
  "usage-details": () => ["Zużycie · ostatnie 7 dni", `<table class="preview-table"><thead><tr><th scope="col">Dzień</th><th scope="col" class="is-number">Tokeny</th></tr></thead><tbody>${usage.map((value, index) => `<tr><td>${days[index]}</td><td class="is-number ui-figure">${value.toLocaleString("pl-PL")} mln</td></tr>`).join("")}</tbody><tfoot><tr><th scope="row">Suma</th><td class="is-number ui-figure">18,4 mln</td></tr></tfoot></table><p class="preview-fine">Wszystkie liczby są przykładowe.</p>`],
  "project-details": () => ["Projekty · ostatnie 7 dni", `<table class="preview-table"><thead><tr><th scope="col">Projekt</th><th scope="col" class="is-number">Tokeny</th><th scope="col" class="is-number">Udział</th></tr></thead><tbody>${projects.map(([name, value, share]) => `<tr><td>${name}</td><td class="is-number ui-figure">${value}</td><td class="is-number ui-figure">${share}%</td></tr>`).join("")}</tbody></table><p class="preview-fine">Wszystkie liczby są przykładowe.</p>`],
  "full-details": () => ["Zakres widoku pełnego", "<p>Obecne analizy limitów, wartości, modeli, szybkości, historii i jakości danych pozostają dostępne.</p><p>Podstawowy i pełny korzystają z tych samych wyników. Zmiana widoku nie rozpoczyna kolejnych obliczeń.</p><p class='preview-fine'>Pełny pulpit w prototypie ilustruje odsłanianie szczegółów. Aktualny interfejs otwiera „Obecna aplikacja” w górnym pasku.</p>"],
  "settings": () => ["Ustawienia", `<p>W aplikacji zachowujemy obecne ustawienia kont, danych i rozliczeń. Tutaj możesz wrócić do wyboru źródeł w prototypie.</p><div class="preview-dialog-actions">${button("Otwórz wybór źródeł", "edit-sources")}</div>`],
};
document.addEventListener("change", event => {
  const key = event.target.dataset?.source;
  if (!sources.some(item => item.key === key)) return;
  state[key] = event.target.checked;
  const next = root.querySelector('[data-action="next"]');
  if (next) next.disabled = !canStart();
  const summary = root.querySelector("#selection-summary");
  if (summary) summary.textContent = selectionSummary();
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
    case "more": state.more = !state.more; break;
    case "tour": state.tour = 0; break;
    case "tour-back": state.tour = Math.max(0, state.tour - 1); break;
    case "tour-next": state.tour = state.tour === lessons.length - 1 ? -1 : state.tour + 1; break;
    case "tour-close": state.tour = -1; break;
    case "close-dialog": dialog.close(); return;
    case "edit-sources":
      if (dialog.open) dialog.close();
      clearInterval(timer); state.stage = "demo"; state.accepted = false;
      state.progress = 0; state.view = "welcome"; state.step = 1; state.tour = -1; break;
    case "nav-detail":
      openDetails(target.dataset.label, "<p>Ten ekran zachowa obecne analizy i wspólny zakres danych. Prototyp obejmuje pierwszy start i Przegląd.</p><p class='preview-fine'>Aktualną wersję obejrzysz przez „Obecna aplikacja” w górnym pasku.</p>"); return;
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
