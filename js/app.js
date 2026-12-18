// Rap Analyse – Hauptanwendung (Wortgenerator, 5 Modi, Beat-Player, Sprachsteuerung, Settings & Shortcuts)
(function () {
  "use strict";

  const MODE_META = {
    stay:    { label: "Wort bleibt",  short: "Wort bleibt", desc: "Bleibt stehen bis benutzt (Enter oder Sprache)" },
    timer:   { label: "Zeitmodus",    short: "Zeitmodus",   desc: "Automatischer Wechsel alle 1–60 Sekunden" },
    endless: { label: "Endlos",       short: "Endlos",      desc: "Freier Flow – manuell oder Auto-Wechsel" },
    rhyme:   { label: "Reim-Modus",   short: "Reim-Modus",  desc: "Reine, mehrsilbige & Assonanz-Reime" },
    theme:   { label: "Themen",       short: "Themen",      desc: "Zufälliges Thema mit passenden Wörtern" },
    game:    { label: "Rhyme Game",   short: "Rhyme Game",  desc: "AABB-Reime im 4/4-Takt bis der Beat endet" }
  };

  const RING_RADIUS = 166;
  const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

  // --- DOM Helpers ---
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  function formatTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return "00:00";
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }

  function formatCountdown(sec) {
    const clamped = Math.max(0, Math.ceil(sec));
    const m = Math.floor(clamped / 60);
    const s = clamped % 60;
    return `${m}:${String(s).padStart(2, "0")}`;
  }

  function shuffleArray(arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // --- App State ---
  const defaultCatIds = window.RAP_WORD_CATEGORIES.map(c => c.id);
  let state = window.RapStorage.loadState(defaultCatIds);

  // Runtime session state
  let wordDeck = [];
  let wordHistory = [];
  let wordHistoryIndex = -1;
  let currentWordEntry = null;

  let activeThemeCategory = null;
  let themeRemainingMs = state.themeDurationSec * 1000;
  let themeTotalMs = state.themeDurationSec * 1000;

  let timerRunning = true;
  let wordRemainingMs = state.intervalSec * 1000;
  let wordTotalMs = state.intervalSec * 1000;
  let lastFrameTime = performance.now();

  let currentChallenge = null;
  let challengeDeck = [];

  let speechCooldownUntil = 0;
  let micStatus = { active: false, supported: false, listening: false };
  let lastTranscriptText = "";

  let player = null;
  let speech = null;
  let recorder = null;
  let rhymeGame = null;
  let savedRecordings = [];
  let recordingObjectUrls = new Map();
  let autoStartedRecording = false;
  let toastTimer = null;
  let pendingUploadFile = null;
  let pendingYtMeta = null;
  let ytLookupToken = 0;

  // --- Data Aggregation (Standard + Custom Kategorien & Wörter) ---
  function getAllCategories() {
    const base = window.RAP_WORD_CATEGORIES.map(cat => ({
      ...cat,
      words: [...cat.words]
    }));

    const customCats = (state.customCategories || []).map(cat => ({
      id: cat.id,
      name: cat.name,
      subtitle: cat.subtitle || "Eigene Kategorie",
      isCustom: true,
      words: []
    }));

    const allCats = [...base, ...customCats];
    const map = new Map(allCats.map(c => [c.id, c]));

    for (const cw of (state.customWords || [])) {
      const targetCat = map.get(cw.categoryId) || allCats[0];
      if (!targetCat) continue;
      targetCat.words.push({
        id: cw.id,
        word: cw.word,
        categoryId: targetCat.id,
        categoryName: targetCat.name,
        difficulty: cw.difficulty || "mittel",
        assoc: Array.isArray(cw.assoc) ? cw.assoc : [],
        rhymes: cw.rhymes || { pure: [], multi: [], slant: [] },
        isCustom: true
      });
    }

    return allCats;
  }

  function getEnabledCategories() {
    const all = getAllCategories();
    if (state.mixAllCategories) {
      return all.filter(c => c.words.length > 0);
    }
    const sel = new Set(state.selectedCategories || []);
    const filtered = all.filter(c => sel.has(c.id) && c.words.length > 0);
    return filtered.length > 0 ? filtered : all.filter(c => c.words.length > 0);
  }

  function getAllPoolWords() {
    return getAllCategories().flatMap(c => c.words);
  }

  function buildActiveWordPool() {
    const cats = state.mode === "theme" && activeThemeCategory
      ? [activeThemeCategory]
      : getEnabledCategories();

    let words = cats.flatMap(c => c.words);
    if (state.difficulty && state.difficulty !== "alle") {
      const byDiff = words.filter(w => w.difficulty === state.difficulty);
      if (byDiff.length > 0) words = byDiff;
    }
    return words;
  }

  function refillWordDeck(excludeWordId) {
    const pool = buildActiveWordPool();
    if (!pool.length) {
      wordDeck = [];
      return;
    }
    let shuffled = shuffleArray(pool);
    if (excludeWordId && shuffled.length > 1 && shuffled[0].id === excludeWordId) {
      const swapIdx = 1 + Math.floor(Math.random() * (shuffled.length - 1));
      [shuffled[0], shuffled[swapIdx]] = [shuffled[swapIdx], shuffled[0]];
    }
    wordDeck = shuffled;
  }

  function persist() {
    window.RapStorage.saveState(state);
  }

  // --- Toast Notifications ---
  function showToast(msg, type = "info") {
    const el = $("#studioToast");
    if (!el) return;
    el.textContent = msg;
    el.className = `studio-toast visible ${type}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.classList.remove("visible");
    }, 3200);
  }

  // --- Theme Selection (Modus 5) ---
  function pickRandomTheme(excludeId) {
    const enabled = getEnabledCategories();
    if (!enabled.length) return;
    let candidates = enabled.filter(c => c.id !== excludeId);
    if (!candidates.length) candidates = enabled;
    activeThemeCategory = candidates[Math.floor(Math.random() * candidates.length)];
    themeTotalMs = state.themeDurationSec * 1000;
    themeRemainingMs = themeTotalMs;
    refillWordDeck(currentWordEntry?.id);
    nextWord({ fromThemeRoll: true });
    renderThemeHeader();
  }

  // --- Word Navigation ---
  function nextWord(opts = {}) {
    const { markUsed = false, viaSpeech = false, fromThemeRoll = false } = opts;

    if (markUsed && currentWordEntry) {
      state.stats.combo += 1;
      state.stats.streak += 1;
      state.stats.wordsUsed += 1;
      if (state.stats.combo > state.stats.bestCombo) {
        state.stats.bestCombo = state.stats.combo;
      }
      persist();
      renderComboHud(true);
      flashRingSuccess(viaSpeech ? "ERKANNT ✓" : "BENUTZT ✓");
    }

    // Falls wir in der History zurückgegangen sind und einfach weiterklicken (ohne neuen Theme-Wechsel)
    if (!fromThemeRoll && !markUsed && wordHistoryIndex < wordHistory.length - 1) {
      wordHistoryIndex++;
      setCurrentWord(wordHistory[wordHistoryIndex], false);
      resetWordTimer();
      return;
    }

    if (wordDeck.length === 0) {
      refillWordDeck(currentWordEntry?.id);
    }
    const nextEntry = wordDeck.shift();
    if (!nextEntry) return;

    if (wordHistoryIndex < wordHistory.length - 1) {
      wordHistory = wordHistory.slice(0, wordHistoryIndex + 1);
    }
    wordHistory.push(nextEntry);
    if (wordHistory.length > 80) {
      wordHistory.shift();
    }
    wordHistoryIndex = wordHistory.length - 1;

    setCurrentWord(nextEntry, true);
    resetWordTimer();
  }

  function prevWord() {
    if (wordHistoryIndex > 0) {
      wordHistoryIndex--;
      setCurrentWord(wordHistory[wordHistoryIndex], false);
      resetWordTimer();
    } else {
      showToast("Kein vorheriges Wort im Verlauf.", "info");
    }
  }

  function setCurrentWord(entry, animate = true) {
    currentWordEntry = entry;
    if (recorder && recorder.isRecording && entry) {
      recorder.addWordToTake(entry.word);
    }
    renderStageWord(animate);
  }

  function resetWordTimer() {
    const sec = state.mode === "theme" ? state.themeAutoWordSec : state.intervalSec;
    wordTotalMs = Math.max(1, sec) * 1000;
    wordRemainingMs = wordTotalMs;
  }

  function flashRingSuccess(badgeText) {
    const stage = $(".stage-core");
    const flashEl = $("#wordSuccessFlash");
    if (stage) {
      stage.classList.remove("hit-flash");
      void stage.offsetWidth;
      stage.classList.add("hit-flash");
    }
    if (flashEl) {
      flashEl.textContent = badgeText;
      flashEl.classList.remove("show");
      void flashEl.offsetWidth;
      flashEl.classList.add("show");
    }
  }

  // --- Challenges ---
  function nextChallenge(completed = false) {
    if (completed) {
      state.stats.challengesCompleted += 1;
      state.stats.combo += 2;
      state.stats.streak += 1;
      if (state.stats.combo > state.stats.bestCombo) {
        state.stats.bestCombo = state.stats.combo;
      }
      persist();
      renderComboHud(true);
      showToast("Challenge gemeistert! +2 Combo", "success");
    }
    if (challengeDeck.length === 0) {
      challengeDeck = shuffleArray(window.RAP_CHALLENGES || []);
      if (currentChallenge && challengeDeck.length > 1 && challengeDeck[0].id === currentChallenge.id) {
        [challengeDeck[0], challengeDeck[1]] = [challengeDeck[1], challengeDeck[0]];
      }
    }
    currentChallenge = challengeDeck.shift();
    renderChallengeCard(true);
  }

  // --- Mode Switching ---
  function setMode(newMode) {
    if (!MODE_META[newMode]) return;
    state.mode = newMode;
    persist();

    // Tabs aktualisieren
    $$(".mode-tab").forEach(btn => {
      const active = btn.dataset.mode === newMode;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });

    // Settings-Select synchronisieren
    const sel = $("#settingMode");
    if (sel) sel.value = newMode;

    if (newMode === "theme") {
      if (!activeThemeCategory) {
        pickRandomTheme(null);
      } else {
        refillWordDeck(currentWordEntry?.id);
        themeTotalMs = state.themeDurationSec * 1000;
        themeRemainingMs = themeTotalMs;
      }
    } else {
      refillWordDeck(currentWordEntry?.id);
    }

    // Mode-Klassen & Stage-Umschaltung (Klassischer Generator vs. Rhyme Game)
    const isGame = newMode === "game";
    $(".freestyle-stage")?.classList.toggle("is-rhyme-mode", newMode === "rhyme");
    $(".freestyle-stage")?.classList.toggle("is-game-mode", isGame);
    $(".stage-core")?.classList.toggle("hidden", isGame);
    $("#rhymeGameStage")?.classList.toggle("hidden", !isGame);

    if (rhymeGame) {
      rhymeGame.setActiveMode(isGame);
    }

    timerRunning = true;
    resetWordTimer();
    renderModeControls();
    renderThemeHeader();
    renderStageWord(false);
    updateCountdownDisplay();
  }

  // --- Rendering: Main Stage ---
  function renderStageWord(animate = true) {
    const wordEl = $("#mainWord");
    const chipsEl = $("#wordChips");
    const rhymePanel = $("#rhymeDockPanel");
    const metaEl = $("#wordMetaLine");

    if (!currentWordEntry || !wordEl || !chipsEl) return;

    const wordText = currentWordEntry.word.toUpperCase();
    wordEl.textContent = wordText;

    // Dynamische Schriftgröße bei sehr langen Wörtern
    wordEl.classList.remove("word-long", "word-xlong");
    if (wordText.length >= 16) {
      wordEl.classList.add("word-xlong");
    } else if (wordText.length >= 11) {
      wordEl.classList.add("word-long");
    }

    if (animate) {
      wordEl.classList.remove("word-enter");
      void wordEl.offsetWidth;
      wordEl.classList.add("word-enter");
    }

    // Kategorie + Schwierigkeit (klickbar zum schnellen Umschalten der Stufe)
    const diffLabel = { leicht: "Leicht", mittel: "Mittel", schwer: "Schwer" }[currentWordEntry.difficulty] || "Mittel";
    const filterBadge = state.difficulty !== "alle" ? ` (Filter)` : "";
    if (metaEl) {
      metaEl.innerHTML = `<span class="meta-cat">${escapeHtml(currentWordEntry.categoryName)}</span><span class="meta-dot">•</span><span class="meta-diff diff-${currentWordEntry.difficulty}">${diffLabel}${filterBadge}</span>`;
    }

    // Reim-Modus: dediziertes Panel SAUBER UNTERHALB des Rings (keine Überlappung!)
    if (state.mode === "rhyme") {
      chipsEl.innerHTML = "";
      chipsEl.classList.add("hidden");
      if (rhymePanel) {
        rhymePanel.classList.remove("hidden");
        renderRhymePanel(rhymePanel, currentWordEntry);
      }
    } else {
      if (rhymePanel) {
        rhymePanel.classList.add("hidden");
        rhymePanel.innerHTML = "";
      }
      chipsEl.classList.remove("hidden", "rhymes-layout");

      const assoc = currentWordEntry.assoc && currentWordEntry.assoc.length > 0
        ? currentWordEntry.assoc.slice(0, 6)
        : getFallbackAssociations(currentWordEntry);

      chipsEl.innerHTML = assoc.map((w, i) => `
        <button class="word-chip interactive-chip" type="button" style="animation-delay:${i * 32}ms" title="Als eingebaut abhaken (+1 Streak)">${escapeHtml(w)}</button>
      `).join("");

      chipsEl.querySelectorAll(".interactive-chip").forEach(btn => {
        btn.addEventListener("click", () => {
          if (btn.classList.contains("chip-hit")) return;
          btn.classList.add("chip-hit");
          state.stats.streak += 1;
          state.stats.combo += 1;
          if (state.stats.combo > state.stats.bestCombo) state.stats.bestCombo = state.stats.combo;
          persist();
          renderComboHud(true);
        });
      });
    }
  }

  function getFallbackAssociations(entry) {
    const cat = getAllCategories().find(c => c.id === entry.categoryId);
    if (!cat) return [];
    return cat.words
      .filter(w => w.id !== entry.id)
      .slice(0, 6)
      .map(w => w.word);
  }

  function renderRhymePanel(container, entry) {
    if (state.hideRhymes) {
      container.classList.add("is-hidden-mode");
      container.innerHTML = `
        <button class="rhyme-hidden-pill" id="btnRevealRhymesInline" type="button">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>
          <span>Reime ausgeblendet (Hard Mode) – Klicke oder drücke <kbd>H</kbd> zum Einblenden</span>
        </button>
      `;
      $("#btnRevealRhymesInline")?.addEventListener("click", toggleHideRhymes);
      return;
    }

    container.classList.remove("is-hidden-mode");
    const rhymes = window.RapRhymeEngine.getRhymes(entry, getAllPoolWords());
    const groups = [
      { label: "Rein", items: rhymes.pure.slice(0, 5), cls: "rhyme-pure" },
      { label: "Mehrsilbig", items: rhymes.multi.slice(0, 4), cls: "rhyme-multi" },
      { label: "Assonanz", items: rhymes.slant.slice(0, 4), cls: "rhyme-slant" }
    ].filter(g => g.items.length > 0);

    if (!groups.length) {
      container.innerHTML = `<div class="rhyme-empty">Freier Reim – zeig deinen Flow!</div>`;
      return;
    }

    container.innerHTML = `
      <div class="rhyme-columns">
        ${groups.map(g => `
          <div class="rhyme-col ${g.cls}">
            <div class="rhyme-col-header">
              <span class="rhyme-type-dot"></span>
              <span class="rhyme-col-title">${g.label}</span>
            </div>
            <div class="rhyme-col-chips">
              ${g.items.map((r, i) => `
                <button class="word-chip interactive-chip ${g.cls}" type="button" style="animation-delay:${i * 25}ms" title="Reim als getroffen markieren (+1 Streak)">${escapeHtml(r)}</button>
              `).join("")}
            </div>
          </div>
        `).join("")}
      </div>
    `;

    container.querySelectorAll(".interactive-chip").forEach(btn => {
      btn.addEventListener("click", () => {
        if (btn.classList.contains("chip-hit")) return;
        btn.classList.add("chip-hit");
        state.stats.streak += 1;
        state.stats.combo += 1;
        if (state.stats.combo > state.stats.bestCombo) state.stats.bestCombo = state.stats.combo;
        persist();
        renderComboHud(true);
      });
    });
  }

  function renderThemeHeader() {
    const banner = $("#themeBanner");
    if (!banner) return;
    if (state.mode !== "theme" || !activeThemeCategory) {
      banner.classList.add("hidden");
      return;
    }
    banner.classList.remove("hidden");
    $("#themeNameLabel").textContent = activeThemeCategory.name.toUpperCase();
    $("#themeTimeBadge").textContent = formatCountdown(themeRemainingMs / 1000);
  }

  function renderModeControls() {
    const bar = $("#stageModeControls");
    if (!bar) return;

    if (state.mode === "stay") {
      bar.innerHTML = `
        <button class="stage-action-btn primary" id="btnMarkUsed" type="button" title="Enter">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg>
          Benutzt <kbd>Enter</kbd>
        </button>
        <button class="stage-action-btn ${state.speechEnabled ? "mic-live" : ""}" id="btnStageSpeech" type="button" title="Spracherkennung (M)">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/></svg>
          ${state.speechEnabled ? "Sprache aktiv" : "Sprache starten"}
        </button>
        <button class="stage-action-btn ghost" id="btnSkipWord" type="button" title="Überspringen (→)">
          Weiter <kbd>→</kbd>
        </button>
      `;
      $("#btnMarkUsed").addEventListener("click", () => nextWord({ markUsed: true }));
      $("#btnStageSpeech").addEventListener("click", toggleSpeechRecognition);
      $("#btnSkipWord").addEventListener("click", () => nextWord({ markUsed: false }));
    } else if (state.mode === "timer") {
      bar.innerHTML = `
        <button class="stage-action-btn primary" id="btnTimerToggle" type="button">
          ${timerRunning ? "Pause" : "Start"}
        </button>
        <div class="stage-slider-group">
          <span class="slider-label">Wechsel</span>
          <input type="range" id="stageIntervalSlider" min="1" max="60" value="${state.intervalSec}" class="studio-range compact" aria-label="Wechselzeit in Sekunden" />
          <span class="slider-value" id="stageIntervalVal">${state.intervalSec}s</span>
        </div>
        <button class="stage-action-btn ghost" id="btnSkipWord" type="button" title="Nächstes Wort (→)">
          Nächstes <kbd>→</kbd>
        </button>
      `;
      $("#btnTimerToggle").addEventListener("click", toggleTimerRunning);
      $("#stageIntervalSlider").addEventListener("input", (e) => {
        setIntervalSeconds(parseInt(e.target.value, 10));
      });
      $("#btnSkipWord").addEventListener("click", () => nextWord({ markUsed: false }));
    } else if (state.mode === "endless") {
      bar.innerHTML = `
        <button class="stage-action-btn ghost" id="btnPrevWord" type="button" title="Vorheriges Wort (←)">
          <kbd>←</kbd> Zurück
        </button>
        <button class="stage-action-btn primary" id="btnNextWord" type="button" title="Nächstes Wort (→)">
          Nächstes Wort <kbd>→</kbd>
        </button>
        <button class="stage-action-btn ${state.endlessAutoSwitch ? "active-toggle" : "ghost"}" id="btnEndlessAuto" type="button">
          Auto (${state.intervalSec}s): ${state.endlessAutoSwitch ? "AN" : "AUS"}
        </button>
      `;
      $("#btnPrevWord").addEventListener("click", prevWord);
      $("#btnNextWord").addEventListener("click", () => nextWord({ markUsed: true }));
      $("#btnEndlessAuto").addEventListener("click", () => {
        state.endlessAutoSwitch = !state.endlessAutoSwitch;
        persist();
        resetWordTimer();
        renderModeControls();
      });
    } else if (state.mode === "rhyme") {
      bar.innerHTML = `
        <button class="stage-action-btn primary" id="btnNextWord" type="button" title="Nächstes Wort (→)">
          Nächstes Wort <kbd>→</kbd>
        </button>
        <button class="stage-action-btn ${state.hideRhymes ? "active-toggle" : "ghost"}" id="btnToggleRhymes" type="button" title="Reime umschalten (H)">
          ${state.hideRhymes ? "Reime einblenden" : "Reime ausblenden"} <kbd>H</kbd>
        </button>
        <button class="stage-action-btn ghost" id="btnMarkUsed" type="button" title="Als benutzt markieren (Enter)">
          Treffer ✓
        </button>
      `;
      $("#btnNextWord").addEventListener("click", () => nextWord({ markUsed: false }));
      $("#btnToggleRhymes").addEventListener("click", toggleHideRhymes);
      $("#btnMarkUsed").addEventListener("click", () => nextWord({ markUsed: true }));
    } else if (state.mode === "theme") {
      bar.innerHTML = `
        <button class="stage-action-btn primary" id="btnNextWord" type="button" title="Nächstes Themenwort (→)">
          Nächstes Wort <kbd>→</kbd>
        </button>
        <button class="stage-action-btn ghost" id="btnRollTheme" type="button">
          Neues Thema ↻
        </button>
        <button class="stage-action-btn ${timerRunning ? "active-toggle" : "ghost"}" id="btnTimerToggle" type="button">
          ${timerRunning ? "Timer läuft" : "Timer pausiert"}
        </button>
      `;
      $("#btnNextWord").addEventListener("click", () => nextWord({ markUsed: true }));
      $("#btnRollTheme").addEventListener("click", () => pickRandomTheme(activeThemeCategory?.id));
      $("#btnTimerToggle").addEventListener("click", toggleTimerRunning);
    }

    // Live-Transcript-Anzeige nur in Modus 1 + Sprache an
    const transcriptBar = $("#speechTranscriptBar");
    if (transcriptBar) {
      const showTr = state.mode === "stay" && state.speechEnabled;
      transcriptBar.classList.toggle("hidden", !showTr);
    }
  }

  function renderComboHud(bump = false) {
    const hud = $("#comboCard");
    if (!hud) return;
    hud.classList.toggle("hidden", !state.showComboHud);
    $("#comboCount").textContent = state.stats.combo;
    $("#streakCount").textContent = `${state.stats.streak}x`;
    if (bump) {
      hud.classList.remove("hud-bump");
      void hud.offsetWidth;
      hud.classList.add("hud-bump");
    }
  }

  function renderChallengeCard(animate = false) {
    const card = $("#challengeCard");
    if (!card) return;
    card.classList.toggle("hidden", !state.showChallenge);
    if (!currentChallenge) return;
    $("#challengeText").textContent = currentChallenge.text;
    $("#challengeTag").textContent = currentChallenge.tag || "CHALLENGE";
    if (animate) {
      card.classList.remove("hud-bump");
      void card.offsetWidth;
      card.classList.add("hud-bump");
    }
  }

  // --- Timer & Smooth 60fps Ring Animation Loop ---
  function toggleTimerRunning() {
    timerRunning = !timerRunning;
    renderModeControls();
    updateCountdownDisplay();
  }

  function setIntervalSeconds(sec) {
    const clamped = Math.max(1, Math.min(60, sec || 15));
    state.intervalSec = clamped;
    persist();
    const s1 = $("#stageIntervalSlider");
    const v1 = $("#stageIntervalVal");
    const s2 = $("#settingInterval");
    const v2 = $("#settingIntervalVal");
    if (s1) s1.value = clamped;
    if (v1) v1.textContent = `${clamped}s`;
    if (s2) s2.value = clamped;
    if (v2) v2.textContent = `${clamped} Sek.`;
    resetWordTimer();
    updateCountdownDisplay();
  }

  function toggleHideRhymes() {
    state.hideRhymes = !state.hideRhymes;
    persist();
    const cb = $("#settingHideRhymes");
    if (cb) cb.checked = state.hideRhymes;
    renderModeControls();
    renderStageWord(false);
  }

  function updateCountdownDisplay() {
    const timerReadout = $("#stageCountdown");
    const ringProgress = $("#ringProgress");
    if (!timerReadout || !ringProgress) return;

    let frac = 1;
    let label = "";

    if (state.mode === "timer") {
      frac = wordTotalMs > 0 ? Math.max(0, wordRemainingMs / wordTotalMs) : 0;
      label = formatCountdown(wordRemainingMs / 1000);
      timerReadout.classList.toggle("paused", !timerRunning);
    } else if (state.mode === "theme") {
      frac = themeTotalMs > 0 ? Math.max(0, themeRemainingMs / themeTotalMs) : 0;
      label = formatCountdown(themeRemainingMs / 1000);
      const badge = $("#themeTimeBadge");
      if (badge) badge.textContent = label;
      timerReadout.classList.toggle("paused", !timerRunning);
    } else if (state.mode === "endless" && state.endlessAutoSwitch) {
      frac = wordTotalMs > 0 ? Math.max(0, wordRemainingMs / wordTotalMs) : 0;
      label = formatCountdown(wordRemainingMs / 1000);
      timerReadout.classList.remove("paused");
    } else if (state.mode === "stay") {
      frac = state.speechEnabled ? 0.85 : 0.45;
      label = state.speechEnabled ? "HÖRT ZU..." : "WARTET";
      timerReadout.classList.remove("paused");
    } else if (state.mode === "rhyme") {
      frac = state.hideRhymes ? 0.35 : 0.72;
      label = state.hideRhymes ? "HARD MODE" : "REIM-LAB";
      timerReadout.classList.remove("paused");
    } else {
      frac = 0.6;
      label = "ENDLOS";
      timerReadout.classList.remove("paused");
    }

    timerReadout.textContent = label;
    const offset = RING_CIRCUMFERENCE * (1 - frac);
    ringProgress.style.strokeDashoffset = offset.toFixed(2);
  }

  function animationLoop(now) {
    const dt = Math.min(250, now - lastFrameTime);
    lastFrameTime = now;

    // Zeitmodus Countdown
    if (state.mode === "timer" && timerRunning) {
      wordRemainingMs -= dt;
      if (wordRemainingMs <= 0) {
        nextWord({ markUsed: false });
      }
    }

    // Endlos-Auto-Wechsel
    if (state.mode === "endless" && state.endlessAutoSwitch) {
      wordRemainingMs -= dt;
      if (wordRemainingMs <= 0) {
        nextWord({ markUsed: false });
      }
    }

    // Themen-Modus Countdown (Thema + optional Wortwechsel innerhalb Thema)
    if (state.mode === "theme" && timerRunning) {
      themeRemainingMs -= dt;
      if (themeRemainingMs <= 0) {
        pickRandomTheme(activeThemeCategory?.id);
        showToast(`Neues Thema: ${activeThemeCategory.name}`, "info");
      } else if (state.themeAutoWord) {
        wordRemainingMs -= dt;
        if (wordRemainingMs <= 0) {
          nextWord({ markUsed: false });
        }
      }
    }

    updateCountdownDisplay();
    renderLiveSpectrum();
    if (rhymeGame && state.mode === "game") {
      rhymeGame.tick();
    }
    requestAnimationFrame(animationLoop);
  }

  // --- Speech Recognition Handling ---
  function toggleSpeechRecognition() {
    if (!speech) return;
    if (state.speechEnabled) {
      speech.stop();
      state.speechEnabled = false;
      persist();
      updateMicUi();
      renderModeControls();
      showToast("Sprachsteuerung deaktiviert.", "info");
    } else {
      const ok = speech.start();
      if (ok) {
        state.speechEnabled = true;
        persist();
        updateMicUi();
        renderModeControls();
        if (state.mode !== "stay") {
          showToast("Mikrofon aktiv! Im Modus „Wort bleibt“ wechseln Wörter automatisch beim Aussprechen.", "success");
        } else {
          showToast("Mikrofon aktiv – sprich das angezeigte Wort im Freestyle aus!", "success");
        }
      }
    }
    const cb = $("#settingSpeech");
    if (cb) cb.checked = state.speechEnabled;
  }

  function handleSpeechTranscript(payload) {
    lastTranscriptText = payload.display || "";
    const trTextEl = $("#speechTranscriptText");
    if (trTextEl && lastTranscriptText) {
      trTextEl.textContent = `„${lastTranscriptText.slice(-52)}“`;
    }

    // In Modus 1 ("Wort bleibt") automatisch prüfen, ob das Wort ausgesprochen wurde
    if (state.mode === "stay" && state.speechEnabled && currentWordEntry) {
      const now = Date.now();
      if (now < speechCooldownUntil) return;

      const matched = window.RapRhymeEngine.matchesSpokenWord(
        payload.fullAlternatives || payload.display,
        currentWordEntry.word
      );
      if (matched) {
        speechCooldownUntil = now + 950;
        if (trTextEl) trTextEl.textContent = `✓ „${currentWordEntry.word}“ erkannt!`;
        nextWord({ markUsed: true, viaSpeech: true });
      }
    }
  }

  function updateMicUi(levelInfo) {
    const pill = $("#micStatusPill");
    const label = $("#micStatusLabel");
    if (!pill || !label) return;

    pill.classList.toggle("active", state.speechEnabled);
    if (!state.speechEnabled) {
      label.textContent = "MIC: AUS";
      $$("#micEqBars span").forEach(b => (b.style.height = "22%"));
      return;
    }

    const dbText = levelInfo && levelInfo.db > -58 ? `${levelInfo.db}dB` : "LIVE";
    label.textContent = `MIC: ON • ${dbText}`;

    if (levelInfo) {
      const bars = $$("#micEqBars span");
      bars.forEach((bar, i) => {
        const wave = 0.65 + 0.35 * Math.sin(performance.now() * 0.012 + i * 1.1);
        const h = Math.max(18, Math.min(100, Math.round(18 + levelInfo.level * 82 * wave)));
        bar.style.height = `${h}%`;
      });
    }
  }

  // --- Audio Player UI ---
  let renderedWaveformBeatId = null;

  function renderPlayerStatus(status) {
    const beat = status.beat;
    const playBtn = $("#btnPlayPause");
    const vinyl = $("#playerVinyl");
    const titleEl = $("#playerBeatTitle");
    const catPill = $("#playerBeatCategory");
    const curTimeEl = $("#playerCurrentTime");
    const durTimeEl = $("#playerDuration");
    const volSlider = $("#volumeSlider");
    const volBtn = $("#btnMute");
    const shuffleBtn = $("#btnShuffleBeats");
    const repeatBtn = $("#btnRepeatBeat");

    if (playBtn) {
      playBtn.classList.toggle("is-playing", status.isPlaying);
      playBtn.setAttribute("aria-label", status.isPlaying ? "Beat pausieren" : "Beat abspielen");
      playBtn.innerHTML = status.isPlaying
        ? `<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>`
        : `<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>`;
    }

    if (vinyl) vinyl.classList.toggle("spinning", status.isPlaying);

    const vinylThumb = $("#playerVinylThumb");
    const ytBadge = $("#playerYtBadge");
    if (vinylThumb) {
      if (beat && beat.sourceType === "youtube" && beat.thumbnail) {
        vinylThumb.src = beat.thumbnail;
        vinylThumb.classList.remove("hidden");
      } else {
        vinylThumb.classList.add("hidden");
      }
    }
    if (ytBadge) {
      ytBadge.classList.toggle("hidden", !(beat && beat.sourceType === "youtube"));
    }

    if (titleEl) {
      if (beat) {
        const bpmStr = beat.bpm ? ` – ${beat.bpm} BPM` : "";
        titleEl.textContent = `${beat.title}${bpmStr}`;
      } else {
        titleEl.textContent = "Kein Beat in Kategorie";
      }
    }

    if (catPill) {
      catPill.textContent = beat ? beat.category : status.category;
    }

    if (curTimeEl) curTimeEl.textContent = formatTime(status.currentTime);
    if (durTimeEl) durTimeEl.textContent = formatTime(status.duration);

    if (volSlider && document.activeElement !== volSlider) {
      volSlider.value = Math.round(status.volume * 100);
      volSlider.style.setProperty("--val", `${Math.round(status.volume * 100)}%`);
    }

    if (volBtn) {
      volBtn.innerHTML = status.muted || status.volume === 0
        ? `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>`
        : `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`;
    }

    if (shuffleBtn) shuffleBtn.classList.toggle("active", status.shuffle);
    if (repeatBtn) repeatBtn.classList.toggle("active", status.repeatOne);

    // Topbar Beat-Kategorie Dropdown-Label
    const topBeatLabel = $("#topBeatCatLabel");
    if (topBeatLabel) topBeatLabel.textContent = status.category;

    // Waveform neu rendern bei Beat-Wechsel
    if (beat && beat.id !== renderedWaveformBeatId) {
      renderedWaveformBeatId = beat.id;
      buildWaveformBars(beat.peaks || []);
      renderBeatLibraryList();
    }

    // Waveform-Fortschritt aktualisieren
    updateWaveformProgress(status.progress);
  }

  function buildWaveformBars(peaks) {
    const container = $("#waveformBars");
    if (!container) return;
    const count = 64;
    const arr = peaks.length >= count
      ? peaks.slice(0, count)
      : Array.from({ length: count }, (_, i) => peaks[i % Math.max(1, peaks.length)] || 35);

    container.innerHTML = arr.map((val, idx) => {
      const h = Math.max(14, Math.min(100, val));
      return `<span class="wf-bar" data-idx="${idx}" style="height:${h}%"></span>`;
    }).join("");
  }

  function updateWaveformProgress(progress) {
    const bars = $$("#waveformBars .wf-bar");
    const activeCount = Math.floor(progress * bars.length);
    for (let i = 0; i < bars.length; i++) {
      bars[i].classList.toggle("played", i < activeCount);
      bars[i].classList.toggle("head", i === activeCount);
    }
    const playhead = $("#waveformPlayhead");
    if (playhead) {
      playhead.style.left = `${(progress * 100).toFixed(2)}%`;
    }
  }

  function renderLiveSpectrum() {
    if (!player) return;
    const bars = $$("#playerSpectrum span");
    const levels = player.getSpectrumBars(bars.length || 14);
    for (let i = 0; i < bars.length; i++) {
      const h = Math.max(14, Math.min(100, Math.round(levels[i] * 100)));
      bars[i].style.height = `${h}%`;
    }

    // Live Beat-Reactive Ring Glow & 4/4 BPM Takt-LEDs
    const ringEl = $(".studio-ring");
    const ledBar = $("#bpmLedBar");
    if (player.isPlaying) {
      const bassEnergy = (levels[0] + levels[1] + levels[2]) / 3;
      if (ringEl) {
        ringEl.style.setProperty("--beat-pulse", bassEnergy.toFixed(3));
        ringEl.classList.add("is-pulsing");
      }
      if (ledBar) {
        const status = player.getStatus();
        const bpm = (status.beat && status.beat.bpm) || 94;
        const beatIdx = Math.floor((status.currentTime * bpm) / 60) % 4;
        const leds = ledBar.querySelectorAll("span");
        leds.forEach((dot, idx) => {
          dot.classList.toggle("active", idx === beatIdx);
          dot.classList.toggle("downbeat", idx === 0 && beatIdx === 0);
        });
      }
    } else {
      if (ringEl) {
        ringEl.style.setProperty("--beat-pulse", "0");
        ringEl.classList.remove("is-pulsing");
      }
      if (ledBar) {
        ledBar.querySelectorAll("span").forEach(dot => {
          dot.classList.remove("active", "downbeat");
        });
      }
    }
  }

  // --- Settings Drawer & Sub-Views ---
  function openSettings(tabName = "training") {
    $("#settingsOverlay").classList.add("open");
    $("#settingsDrawer").classList.add("open");
    switchSettingsTab(tabName);
    syncSettingsUi();
  }

  function closeSettings() {
    $("#settingsOverlay").classList.remove("open");
    $("#settingsDrawer").classList.remove("open");
  }

  function switchSettingsTab(tabName) {
    $$(".drawer-tab").forEach(t => t.classList.toggle("active", t.dataset.tab === tabName));
    $$(".drawer-panel").forEach(p => p.classList.toggle("active", p.dataset.panel === tabName));
  }

  function syncSettingsUi() {
    $("#settingMode").value = state.mode;
    $("#settingDifficulty").value = state.difficulty;
    $("#settingInterval").value = state.intervalSec;
    $("#settingIntervalVal").textContent = `${state.intervalSec} Sek.`;
    $("#settingThemeDuration").value = state.themeDurationSec;
    $("#settingThemeDurationVal").textContent = `${state.themeDurationSec} Sek.`;
    $("#settingThemeWordInterval").value = state.themeAutoWordSec;
    $("#settingThemeWordIntervalVal").textContent = `${state.themeAutoWordSec} Sek.`;
    $("#settingThemeAutoWord").checked = state.themeAutoWord;
    $("#settingSpeech").checked = state.speechEnabled;
    if ($("#settingAutoRecord")) $("#settingAutoRecord").checked = !!state.autoRecordWithBeat;
    if ($("#settingRecordMixBeat")) $("#settingRecordMixBeat").checked = !!state.recordMixBeat;
    $("#settingHideRhymes").checked = state.hideRhymes;
    $("#settingShowChallenge").checked = state.showChallenge;
    $("#settingShowCombo").checked = state.showComboHud;
    $("#settingMixAll").checked = state.mixAllCategories;
    $("#settingBeatCategory").value = state.beatCategory;

    renderCategoriesGrid();
    renderCustomWordSelectors();
    renderCustomEntriesList();
    renderBeatLibraryList();
  }

  function renderCategoriesGrid() {
    const grid = $("#categoriesGrid");
    if (!grid) return;
    const allCats = getAllCategories();
    const selectedSet = new Set(state.selectedCategories || []);

    grid.innerHTML = allCats.map(cat => {
      const checked = state.mixAllCategories || selectedSet.has(cat.id);
      return `
        <label class="cat-check-card ${checked ? "selected" : ""} ${state.mixAllCategories ? "mix-locked" : ""}">
          <input type="checkbox" data-cat-id="${escapeHtml(cat.id)}" ${checked ? "checked" : ""} ${state.mixAllCategories ? "disabled" : ""} />
          <div class="cat-check-info">
            <span class="cat-check-name">${escapeHtml(cat.name)}${cat.isCustom ? " ★" : ""}</span>
            <span class="cat-check-count">${cat.words.length} Wörter</span>
          </div>
        </label>
      `;
    }).join("");

    grid.querySelectorAll("input[type='checkbox']").forEach(cb => {
      cb.addEventListener("change", () => {
        const id = cb.dataset.catId;
        const set = new Set(state.selectedCategories || []);
        if (cb.checked) {
          set.add(id);
        } else {
          if (set.size <= 1) {
            cb.checked = true;
            showToast("Mindestens eine Kategorie muss aktiv bleiben.", "info");
            return;
          }
          set.delete(id);
        }
        state.selectedCategories = Array.from(set);
        persist();
        refillWordDeck(currentWordEntry?.id);
        renderCategoriesGrid();
      });
    });
  }

  function renderCustomWordSelectors() {
    const sel = $("#customWordCategory");
    if (!sel) return;
    const prevVal = sel.value;
    const allCats = getAllCategories();
    sel.innerHTML = allCats.map(c => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}${c.isCustom ? " (Eigene)" : ""}</option>`).join("");
    if (prevVal && allCats.some(c => c.id === prevVal)) {
      sel.value = prevVal;
    }
  }

  function renderCustomEntriesList() {
    const list = $("#customWordsList");
    if (!list) return;
    const cCats = state.customCategories || [];
    const cWords = state.customWords || [];

    if (!cCats.length && !cWords.length) {
      list.innerHTML = `<p class="empty-hint">Noch keine eigenen Kategorien oder Wörter angelegt.</p>`;
      return;
    }

    const catMap = new Map(getAllCategories().map(c => [c.id, c.name]));
    let html = "";

    if (cCats.length) {
      html += `<div class="custom-subhead">Eigene Kategorien (${cCats.length})</div>`;
      html += cCats.map(c => `
        <div class="custom-item-row">
          <div>
            <strong>${escapeHtml(c.name)}</strong>
            <span class="item-meta">Kategorie</span>
          </div>
          <button class="icon-del-btn" data-del-cat="${escapeHtml(c.id)}" title="Kategorie löschen" type="button">✕</button>
        </div>
      `).join("");
    }

    if (cWords.length) {
      html += `<div class="custom-subhead">Eigene Wörter (${cWords.length})</div>`;
      html += cWords.map(w => `
        <div class="custom-item-row">
          <div>
            <strong>${escapeHtml(w.word)}</strong>
            <span class="item-meta">${escapeHtml(catMap.get(w.categoryId) || "Eigene")} • ${w.difficulty}</span>
          </div>
          <button class="icon-del-btn" data-del-word="${escapeHtml(w.id)}" title="Wort löschen" type="button">✕</button>
        </div>
      `).join("");
    }

    list.innerHTML = html;

    list.querySelectorAll("[data-del-cat]").forEach(btn => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.delCat;
        state.customCategories = state.customCategories.filter(c => c.id !== id);
        state.customWords = state.customWords.filter(w => w.categoryId !== id);
        state.selectedCategories = state.selectedCategories.filter(cid => cid !== id);
        persist();
        refillWordDeck(currentWordEntry?.id);
        syncSettingsUi();
        showToast("Eigene Kategorie entfernt.", "info");
      });
    });

    list.querySelectorAll("[data-del-word]").forEach(btn => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.delWord;
        state.customWords = state.customWords.filter(w => w.id !== id);
        persist();
        refillWordDeck(currentWordEntry?.id);
        syncSettingsUi();
        showToast("Eigenes Wort entfernt.", "info");
      });
    });
  }

  function renderBeatLibraryList() {
    const list = $("#beatLibraryList");
    if (!list || !player) return;
    const query = ($("#beatLibrarySearch")?.value || "").trim().toLowerCase();
    let beats = player.getAllBeats();
    if (query) {
      beats = beats.filter(b =>
        b.title.toLowerCase().includes(query) ||
        b.category.toLowerCase().includes(query) ||
        (b.bpm && String(b.bpm).includes(query))
      );
    }
    const curId = player.currentBeat?.id;

    if (!beats.length) {
      list.innerHTML = `<p class="empty-hint">Keine Beats für „${escapeHtml(query)}“ gefunden.</p>`;
      return;
    }

    list.innerHTML = beats.map(b => {
      const isCurrent = b.id === curId;
      const isYt = b.sourceType === "youtube";
      const badgeHtml = isYt
        ? ' <span class="badge-yt">YouTube</span>'
        : (b.isCustom ? ' <span class="badge-own">Eigener</span>' : "");
      const thumbHtml = isYt && b.thumbnail
        ? `<img class="beat-lib-thumb" src="${escapeHtml(b.thumbnail)}" alt="" />`
        : `<span class="beat-lib-dot"></span>`;
      const durText = b.duration > 0 ? ` • ${formatTime(b.duration)}` : (isYt ? " • Stream" : "");
      return `
        <div class="beat-lib-item ${isCurrent ? "playing" : ""}" data-beat-id="${escapeHtml(b.id)}">
          <div class="beat-lib-main">
            ${thumbHtml}
            <div class="beat-lib-text">
              <div class="beat-lib-title">${escapeHtml(b.title)}${badgeHtml}</div>
              <div class="beat-lib-sub">${escapeHtml(b.category)}${b.bpm ? ` • ${b.bpm} BPM` : ""}${durText}</div>
            </div>
          </div>
          <div class="beat-lib-actions">
            ${b.isCustom ? `<button class="icon-del-btn" data-del-beat="${escapeHtml(b.id)}" title="Beat entfernen" type="button">✕</button>` : ""}
          </div>
        </div>
      `;
    }).join("");

    list.querySelectorAll(".beat-lib-item").forEach(row => {
      row.addEventListener("click", (e) => {
        if (e.target.closest("[data-del-beat]")) return;
        const id = row.dataset.beatId;
        player.selectBeatById(id, true);
        renderBeatLibraryList();
      });
    });

    list.querySelectorAll("[data-del-beat]").forEach(btn => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        await player.removeCustomBeat(btn.dataset.delBeat);
        showToast("Eigener Beat gelöscht.", "info");
      });
    });
  }

  // --- Upload / YouTube Beat Modal ---
  function switchModalSourceTab(tabName) {
    $$(".modal-tab-btn").forEach(b => b.classList.toggle("active", b.dataset.sourceTab === tabName));
    $$(".modal-tab-panel").forEach(p => p.classList.toggle("active", p.dataset.sourcePanel === tabName));
    if (tabName === "youtube") {
      setTimeout(() => $("#ytBeatUrl")?.focus(), 40);
    }
  }

  function openUploadModal(defaultTab = "youtube") {
    pendingUploadFile = null;
    pendingYtMeta = null;
    $("#uploadBeatModal").classList.add("open");
    switchModalSourceTab(defaultTab);

    // Reset YouTube Tab
    $("#ytBeatUrl").value = "";
    $("#ytBeatTitle").value = "";
    $("#ytBeatBpm").value = "";
    $("#ytBeatCategory").value = "YouTube";
    $("#ytPreviewCard").classList.add("hidden");
    $("#ytUrlStatus").textContent = "Unterstützt youtube.com, youtu.be, YouTube Music & Shorts";
    $("#ytUrlStatus").className = "input-hint";
    $("#btnConfirmYtBeat").disabled = true;

    // Reset File Tab
    $("#uploadBeatFile").value = "";
    $("#uploadDropLabel").textContent = "Audiodatei hier ablegen oder klicken (.mp3, .wav, .ogg, .m4a)";
    $("#uploadBeatTitle").value = "";
    $("#uploadBeatBpm").value = "";
    $("#uploadBeatCategory").value = "Boom Bap";
    $("#btnConfirmUpload").disabled = true;
  }

  function closeUploadModal() {
    $("#uploadBeatModal").classList.remove("open");
    pendingUploadFile = null;
    pendingYtMeta = null;
  }

  async function handleYouTubeUrlInput(rawVal) {
    const val = (rawVal || "").trim();
    const statusEl = $("#ytUrlStatus");
    const previewCard = $("#ytPreviewCard");
    const confirmBtn = $("#btnConfirmYtBeat");

    if (!val) {
      pendingYtMeta = null;
      previewCard.classList.add("hidden");
      statusEl.textContent = "Unterstützt youtube.com, youtu.be, YouTube Music & Shorts";
      statusEl.className = "input-hint";
      confirmBtn.disabled = true;
      return;
    }

    const vid = window.RapAudioPlayer.extractYouTubeId(val);
    if (!vid) {
      pendingYtMeta = null;
      previewCard.classList.add("hidden");
      statusEl.textContent = "Kein gültiger YouTube-Link erkannt.";
      statusEl.className = "input-hint error";
      confirmBtn.disabled = true;
      return;
    }

    const token = ++ytLookupToken;
    const thumbUrl = `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;
    pendingYtMeta = {
      youtubeId: vid,
      url: `https://www.youtube.com/watch?v=${vid}`,
      thumbnail: thumbUrl,
      title: `YouTube Beat (${vid})`
    };

    $("#ytPreviewThumb").src = thumbUrl;
    $("#ytPreviewTitle").textContent = "Lade Video-Titel von YouTube...";
    previewCard.classList.remove("hidden");
    statusEl.textContent = `YouTube-Video erkannt (ID: ${vid})`;
    statusEl.className = "input-hint ok";
    confirmBtn.disabled = false;

    const meta = await window.RapAudioPlayer.fetchYouTubeMetadata(vid);
    if (token !== ytLookupToken) return;

    if (meta.title) {
      pendingYtMeta.title = meta.title;
      $("#ytPreviewTitle").textContent = meta.title;
      $("#ytBeatTitle").value = meta.title;
    } else {
      $("#ytPreviewTitle").textContent = `YouTube Beat (${vid})`;
      if (!$("#ytBeatTitle").value) $("#ytBeatTitle").value = `YouTube Beat (${vid})`;
    }
    if (meta.bpm) {
      $("#ytBeatBpm").value = meta.bpm;
    }
    if (meta.category) {
      $("#ytBeatCategory").value = meta.category;
    }
  }

  function handleSelectedUploadFile(file) {
    if (!file) return;
    if (!file.type.startsWith("audio/") && !/\.(mp3|wav|ogg|m4a|flac|aac|webm)$/i.test(file.name)) {
      showToast("Bitte wähle eine gültige Audiodatei (MP3, WAV, OGG, M4A).", "error");
      return;
    }
    pendingUploadFile = file;
    $("#uploadDropLabel").textContent = `Ausgewählt: ${file.name} (${(file.size / (1024 * 1024)).toFixed(2)} MB)`;
    const baseName = file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
    if (!$("#uploadBeatTitle").value) {
      $("#uploadBeatTitle").value = baseName;
    }
    const bpmMatch = file.name.match(/(\d{2,3})\s*bpm/i);
    if (bpmMatch && !$("#uploadBeatBpm").value) {
      $("#uploadBeatBpm").value = bpmMatch[1];
    }
    $("#btnConfirmUpload").disabled = false;
  }

  // --- Freestyle Recorder & MP3-Archiv ---
  async function loadSavedRecordings() {
    savedRecordings = await window.RapStorage.loadRecordings();
    updateRecordingsBadge();
    renderRecordingsList();
  }

  function updateRecordingsBadge() {
    const badge = $("#recordingsBadge");
    if (!badge) return;
    const count = savedRecordings.length;
    badge.textContent = count;
    badge.classList.toggle("hidden", count === 0);
  }

  function renderRecorderUi(status) {
    const pill = $("#btnRecordToggle");
    const label = $("#recStatusLabel");
    const modalBtn = $("#btnRecordFromModal");

    if (pill && label) {
      pill.classList.toggle("recording", status.isRecording);
      pill.classList.toggle("encoding", status.isEncoding);
      if (status.isEncoding) {
        label.textContent = "MP3...";
      } else if (status.isRecording) {
        label.textContent = formatTime(status.elapsedSec);
      } else {
        label.textContent = "REC";
      }
    }

    if (modalBtn) {
      if (status.isEncoding) {
        modalBtn.textContent = "MP3 wird erstellt...";
        modalBtn.disabled = true;
      } else if (status.isRecording) {
        modalBtn.textContent = `■ Aufnahme stoppen & als MP3 speichern (${formatTime(status.elapsedSec)})`;
        modalBtn.disabled = false;
      } else {
        modalBtn.textContent = "● Jetzt Aufnahme starten";
        modalBtn.disabled = false;
      }
    }
  }

  async function startFreestyleRecording(isAuto = false) {
    if (!recorder || recorder.isRecording || recorder.isEncoding) return;
    const beatTitle = player?.currentBeat ? player.currentBeat.title : "";
    const isYt = player?.currentBeat?.sourceType === "youtube";
    const beatStream = state.recordMixBeat && !isYt ? player.getBeatCaptureStream() : null;

    const ok = await recorder.start({
      beatTitle,
      mode: MODE_META[state.mode]?.label || state.mode,
      currentWord: currentWordEntry?.word || "",
      beatStream,
      mixBeat: !!state.recordMixBeat && !isYt
    });

    if (ok) {
      autoStartedRecording = !!isAuto;
      if (state.recordMixBeat && isYt && !isAuto) {
        showToast("Aufnahme läuft (bei YouTube-Beats wird klar deine Stimme aufgenommen).", "info");
      } else if (!isAuto) {
        showToast("Aufnahme läuft – drücke V oder Stopp zum Speichern als MP3!", "success");
      }
    }
  }

  async function stopFreestyleRecording() {
    if (!recorder || !recorder.isRecording) return;
    autoStartedRecording = false;
    await recorder.stopAndSave();
  }

  async function toggleFreestyleRecording() {
    if (!recorder) return;
    if (recorder.isRecording) {
      await stopFreestyleRecording();
    } else {
      await startFreestyleRecording(false);
    }
  }

  function formatBytes(bytes) {
    if (!bytes) return "0 KB";
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }

  function openRecordingsModal() {
    $("#modalAutoRecord").checked = !!state.autoRecordWithBeat;
    $("#modalRecordMixBeat").checked = !!state.recordMixBeat;
    renderRecordingsList();
    renderRecorderUi(recorder ? recorder.getStatus() : { isRecording: false, isEncoding: false, elapsedSec: 0 });
    $("#recordingsModal").classList.add("open");
  }

  function closeRecordingsModal() {
    $("#recordingsModal").classList.remove("open");
    // Laufende Vorschau-Audio-Elemente im Modal pausieren
    $$("#recordingsList audio").forEach(a => a.pause());
  }

  function renderRecordingsList() {
    const list = $("#recordingsList");
    const summary = $("#recordingsSummary");
    if (!list) return;

    if (summary) {
      const n = savedRecordings.length;
      summary.textContent = n === 1 ? "1 MP3-Aufnahme gespeichert" : `${n} MP3-Aufnahmen gespeichert`;
    }

    if (!savedRecordings.length) {
      list.innerHTML = `
        <div class="empty-rec-state">
          <p>Noch keine Freestyle-Aufnahmen gespeichert.</p>
          <small>Klicke oben auf <strong>● REC</strong> (oder drücke <kbd>V</kbd>) bzw. aktiviere <strong>Auto-Aufnahme beim Beat-Start</strong>, um deine Freestyles als echte <strong>.mp3</strong>-Datei zu speichern.</small>
        </div>
      `;
      return;
    }

    list.innerHTML = savedRecordings.map(rec => {
      let url = recordingObjectUrls.get(rec.id);
      if (!url && rec.blob) {
        url = URL.createObjectURL(rec.blob);
        recordingObjectUrls.set(rec.id, url);
      }
      const mixBadge = rec.mixedWithBeat
        ? `<span class="rec-tag mix">Stimme + Beat</span>`
        : `<span class="rec-tag voice">Stimme</span>`;
      const wordsPreview = Array.isArray(rec.words) && rec.words.length > 0
        ? `<div class="rec-words-strip">${rec.words.slice(0, 8).map(w => `<span>${escapeHtml(w)}</span>`).join("")}${rec.words.length > 8 ? `<span>+${rec.words.length - 8}</span>` : ""}</div>`
        : "";

      return `
        <div class="recording-card" data-rec-id="${escapeHtml(rec.id)}">
          <div class="rec-card-top">
            <div class="rec-card-meta">
              <div class="rec-card-title">${escapeHtml(rec.title)}</div>
              <div class="rec-card-sub">
                ${mixBadge}
                <span>${formatTime(rec.duration)}</span>
                <span>•</span>
                <span>${formatBytes(rec.sizeBytes)}</span>
                ${rec.mode ? `<span>• ${escapeHtml(rec.mode)}</span>` : ""}
              </div>
            </div>
            <div class="rec-card-actions">
              <button class="mini-btn primary rec-dl-btn" data-dl-rec="${escapeHtml(rec.id)}" type="button" title="Als MP3 herunterladen">⬇ MP3</button>
              <button class="icon-del-btn" data-del-rec="${escapeHtml(rec.id)}" type="button" title="Aufnahme löschen">✕</button>
            </div>
          </div>
          ${wordsPreview}
          <audio class="rec-audio-player" controls preload="metadata" src="${url || ""}"></audio>
        </div>
      `;
    }).join("");

    list.querySelectorAll("[data-dl-rec]").forEach(btn => {
      btn.addEventListener("click", () => {
        const rec = savedRecordings.find(r => r.id === btn.dataset.dlRec);
        if (rec) {
          window.RapRecorder.triggerMp3Download(rec);
          showToast(`Download gestartet: ${rec.title}.mp3`, "success");
        }
      });
    });

    list.querySelectorAll("[data-del-rec]").forEach(btn => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.delRec;
        await window.RapStorage.deleteRecording(id);
        const url = recordingObjectUrls.get(id);
        if (url) {
          URL.revokeObjectURL(url);
          recordingObjectUrls.delete(id);
        }
        savedRecordings = savedRecordings.filter(r => r.id !== id);
        updateRecordingsBadge();
        renderRecordingsList();
        showToast("Aufnahme gelöscht.", "info");
      });
    });
  }

  // --- Session Stats Modal ---
  function openStatsModal() {
    $("#statWordsUsed").textContent = state.stats.wordsUsed;
    $("#statCombo").textContent = state.stats.combo;
    $("#statBestCombo").textContent = state.stats.bestCombo;
    $("#statChallenges").textContent = state.stats.challengesCompleted;
    $("#statsModal").classList.add("open");
  }

  function closeStatsModal() {
    $("#statsModal").classList.remove("open");
  }

  // --- Fullscreen ---
  function toggleFullscreen() {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }

  // --- Topbar Beat Category Dropdown ---
  function buildTopBeatMenu() {
    const menu = $("#topBeatDropdownMenu");
    if (!menu) return;
    menu.innerHTML = window.RapAudioPlayer.BEAT_CATEGORIES.map(cat => `
      <button type="button" class="dropdown-item ${state.beatCategory === cat ? "active" : ""}" data-bcat="${escapeHtml(cat)}">
        <span>${escapeHtml(cat)}</span>
        <span class="dropdown-count" data-bcat-count="${escapeHtml(cat)}"></span>
      </button>
    `).join("");

    menu.querySelectorAll(".dropdown-item").forEach(btn => {
      btn.addEventListener("click", () => {
        const cat = btn.dataset.bcat;
        selectBeatCategory(cat);
        $("#topBeatDropdown").classList.remove("open");
      });
    });
    updateBeatCategoryCounts();
  }

  function updateBeatCategoryCounts() {
    if (!player) return;
    const all = player.getAllBeats();
    $$("[data-bcat-count]").forEach(el => {
      const cat = el.dataset.bcatCount;
      let count = 0;
      if (cat === "Alle") count = all.length;
      else if (cat === "YouTube") count = player.youtubeBeats.length;
      else if (cat === "Eigene") count = player.youtubeBeats.length + player.customBeats.length;
      else count = all.filter(b => b.category.toLowerCase() === cat.toLowerCase()).length;
      el.textContent = count;
    });
  }

  function selectBeatCategory(cat) {
    state.beatCategory = cat;
    persist();
    if (player) {
      player.setCategory(cat, true);
    }
    const sel = $("#settingBeatCategory");
    if (sel) sel.value = cat;
    $$("#topBeatDropdownMenu .dropdown-item").forEach(i => {
      i.classList.toggle("active", i.dataset.bcat === cat);
    });
    showToast(`Beat-Kategorie: ${cat}`, "info");
  }

  // --- Event Listeners Binding ---
  function bindEvents() {
    // Mode Tabs
    $$(".mode-tab").forEach(btn => {
      btn.addEventListener("click", () => setMode(btn.dataset.mode));
    });

    // Topbar Controls
    $("#btnRecordToggle").addEventListener("click", toggleFreestyleRecording);
    $("#btnOpenRecordings").addEventListener("click", openRecordingsModal);
    $("#btnCloseRecordingsModal").addEventListener("click", closeRecordingsModal);
    $("#recordingsModal").addEventListener("click", (e) => {
      if (e.target === $("#recordingsModal")) closeRecordingsModal();
    });
    $("#btnRecordFromModal").addEventListener("click", toggleFreestyleRecording);

    const setAutoRecord = (val) => {
      state.autoRecordWithBeat = !!val;
      persist();
      if ($("#settingAutoRecord")) $("#settingAutoRecord").checked = state.autoRecordWithBeat;
      if ($("#modalAutoRecord")) $("#modalAutoRecord").checked = state.autoRecordWithBeat;
      showToast(
        state.autoRecordWithBeat
          ? "Auto-Aufnahme aktiv: Nimmt beim Beat-Start automatisch als MP3 auf!"
          : "Auto-Aufnahme deaktiviert.",
        "info"
      );
    };
    const setRecordMix = (val) => {
      state.recordMixBeat = !!val;
      persist();
      if ($("#settingRecordMixBeat")) $("#settingRecordMixBeat").checked = state.recordMixBeat;
      if ($("#modalRecordMixBeat")) $("#modalRecordMixBeat").checked = state.recordMixBeat;
    };

    $("#modalAutoRecord").addEventListener("change", (e) => setAutoRecord(e.target.checked));
    $("#modalRecordMixBeat").addEventListener("change", (e) => setRecordMix(e.target.checked));
    $("#settingAutoRecord").addEventListener("change", (e) => setAutoRecord(e.target.checked));
    $("#settingRecordMixBeat").addEventListener("change", (e) => setRecordMix(e.target.checked));

    $("#micStatusPill").addEventListener("click", toggleSpeechRecognition);

    $("#btnTopBeatDropdown").addEventListener("click", (e) => {
      e.stopPropagation();
      $("#topBeatDropdown").classList.toggle("open");
      updateBeatCategoryCounts();
    });

    document.addEventListener("click", (e) => {
      if (!e.target.closest("#topBeatDropdown")) {
        $("#topBeatDropdown")?.classList.remove("open");
      }
    });

    $("#btnFullscreen").addEventListener("click", toggleFullscreen);
    $("#btnStats").addEventListener("click", openStatsModal);
    $("#comboCard").addEventListener("click", openStatsModal);
    $("#btnSettings").addEventListener("click", () => openSettings("training"));
    $("#btnCloseSettings").addEventListener("click", closeSettings);
    $("#settingsOverlay").addEventListener("click", closeSettings);

    // Ein-Klick Schwierigkeitsgrad-Wechsel direkt unter dem Hauptwort
    $("#wordMetaLine").addEventListener("click", () => {
      const order = ["alle", "leicht", "mittel", "schwer"];
      const labels = { alle: "Alle Stufen", leicht: "Leicht", mittel: "Mittel", schwer: "Schwer" };
      const nextIdx = (order.indexOf(state.difficulty) + 1) % order.length;
      state.difficulty = order[nextIdx];
      persist();
      if ($("#settingDifficulty")) $("#settingDifficulty").value = state.difficulty;
      refillWordDeck(currentWordEntry?.id);
      nextWord({ markUsed: false });
      showToast(`Schwierigkeit: ${labels[state.difficulty]}`, "info");
    });

    // Beat-Suche in der Bibliothek
    $("#beatLibrarySearch")?.addEventListener("input", () => renderBeatLibraryList());

    // Rhyme Game Controls
    $("#btnRgStart")?.addEventListener("click", () => {
      if (rhymeGame) rhymeGame.startNewRun(true);
    });
    $("#btnRgBpmDown")?.addEventListener("click", () => {
      if (rhymeGame) rhymeGame.adjustBpm(-2);
    });
    $("#btnRgBpmUp")?.addEventListener("click", () => {
      if (rhymeGame) rhymeGame.adjustBpm(2);
    });
    $("#btnRgHalfTime")?.addEventListener("click", () => {
      if (rhymeGame) rhymeGame.toggleHalfTime();
    });
    $("#btnRgSyncOne")?.addEventListener("click", () => {
      if (rhymeGame) {
        rhymeGame.snapToBeatOne();
        showToast("Takt-Anfang auf Beat 1 synchronisiert!", "info");
      }
    });
    $("#btnRgReplaySame")?.addEventListener("click", () => {
      if (rhymeGame) rhymeGame.startNewRun(true);
    });
    $("#btnRgReplayNext")?.addEventListener("click", () => {
      if (player) player.next(false);
      if (rhymeGame) rhymeGame.startNewRun(true);
    });

    // Challenge HUD
    $("#btnCompleteChallenge").addEventListener("click", () => nextChallenge(true));
    $("#btnRerollChallenge").addEventListener("click", () => nextChallenge(false));

    // Beat Player Dock
    $("#btnPlayPause").addEventListener("click", () => player.togglePlay());
    $("#btnNextBeat").addEventListener("click", () => player.next(true));
    $("#btnPrevBeat").addEventListener("click", () => player.prev(true));
    $("#btnShuffleBeats").addEventListener("click", () => {
      state.shuffleBeats = !state.shuffleBeats;
      persist();
      player.setShuffle(state.shuffleBeats);
      showToast(state.shuffleBeats ? "Zufallswiedergabe aktiv" : "Reihenfolge aktiv", "info");
    });
    $("#btnRepeatBeat").addEventListener("click", () => {
      state.repeatOneBeat = !state.repeatOneBeat;
      persist();
      player.setRepeatOne(state.repeatOneBeat);
      showToast(state.repeatOneBeat ? "Aktuellen Beat wiederholen" : "Automatisch nächster zufälliger Beat", "info");
    });

    $("#playerBeatCategory").addEventListener("click", () => openSettings("beats"));

    $("#btnMute").addEventListener("click", () => player.toggleMute());
    $("#volumeSlider").addEventListener("input", (e) => {
      const pct = parseInt(e.target.value, 10);
      e.target.style.setProperty("--val", `${pct}%`);
      state.volume = pct / 100;
      persist();
      player.setVolume(state.volume);
    });

    // Interactive Waveform Scrubbing
    const wfTrack = $("#waveformTrack");
    let isScrubbing = false;
    const scrubAtEvent = (e) => {
      const rect = wfTrack.getBoundingClientRect();
      const clientX = e.touches ? e.touches[0].clientX : e.clientX;
      const frac = (clientX - rect.left) / rect.width;
      player.seekToFraction(frac);
    };
    wfTrack.addEventListener("mousedown", (e) => { isScrubbing = true; scrubAtEvent(e); });
    window.addEventListener("mousemove", (e) => { if (isScrubbing) scrubAtEvent(e); });
    window.addEventListener("mouseup", () => { isScrubbing = false; });
    wfTrack.addEventListener("touchstart", (e) => { scrubAtEvent(e); }, { passive: true });

    // Upload / YouTube Beat Modal
    $("#btnUploadBeat").addEventListener("click", () => openUploadModal("youtube"));
    $("#btnAddYtFromDrawer").addEventListener("click", () => { closeSettings(); openUploadModal("youtube"); });
    $("#btnUploadBeatFromDrawer").addEventListener("click", () => { closeSettings(); openUploadModal("file"); });
    $("#btnCloseUploadModal").addEventListener("click", closeUploadModal);
    $("#uploadBeatModal").addEventListener("click", (e) => {
      if (e.target === $("#uploadBeatModal")) closeUploadModal();
    });

    $$(".modal-tab-btn").forEach(btn => {
      btn.addEventListener("click", () => switchModalSourceTab(btn.dataset.sourceTab));
    });

    $("#ytBeatUrl").addEventListener("input", (e) => handleYouTubeUrlInput(e.target.value));
    $("#ytBeatUrl").addEventListener("paste", (e) => {
      setTimeout(() => handleYouTubeUrlInput(e.target.value), 10);
    });
    ["#ytBeatUrl", "#ytBeatTitle", "#ytBeatBpm"].forEach(sel => {
      $(sel)?.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !$("#btnConfirmYtBeat").disabled) {
          e.preventDefault();
          $("#btnConfirmYtBeat").click();
        }
      });
    });

    $("#btnConfirmYtBeat").addEventListener("click", () => {
      if (!pendingYtMeta || !pendingYtMeta.youtubeId) return;
      try {
        const res = player.addYouTubeBeat({
          url: pendingYtMeta.url,
          youtubeId: pendingYtMeta.youtubeId,
          title: $("#ytBeatTitle").value.trim() || pendingYtMeta.title,
          category: $("#ytBeatCategory").value,
          bpm: $("#ytBeatBpm").value,
          thumbnail: pendingYtMeta.thumbnail
        });
        closeUploadModal();
        player.selectBeatById(res.beat.id, true);
        updateBeatCategoryCounts();
        renderBeatLibraryList();
        showToast(
          res.alreadyExists
            ? `YouTube-Beat „${res.beat.title}“ war schon in der Bibliothek – wird abgespielt!`
            : `YouTube-Beat „${res.beat.title}“ hinzugefügt & gestartet!`,
          "success"
        );
      } catch (err) {
        showToast(err.message || "YouTube-Beat konnte nicht hinzugefügt werden.", "error");
      }
    });

    const dropzone = $("#uploadDropzone");
    const fileInput = $("#uploadBeatFile");
    dropzone.addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", (e) => handleSelectedUploadFile(e.target.files[0]));
    dropzone.addEventListener("dragover", (e) => { e.preventDefault(); dropzone.classList.add("drag-over"); });
    dropzone.addEventListener("dragleave", () => dropzone.classList.remove("drag-over"));
    dropzone.addEventListener("drop", (e) => {
      e.preventDefault();
      dropzone.classList.remove("drag-over");
      if (e.dataTransfer.files[0]) handleSelectedUploadFile(e.dataTransfer.files[0]);
    });

    $("#btnConfirmUpload").addEventListener("click", async () => {
      if (!pendingUploadFile) return;
      const btn = $("#btnConfirmUpload");
      btn.disabled = true;
      btn.textContent = "Analysiere Audio...";
      try {
        const beat = await player.addCustomBeat(pendingUploadFile, {
          title: $("#uploadBeatTitle").value,
          category: $("#uploadBeatCategory").value,
          bpm: $("#uploadBeatBpm").value
        });
        closeUploadModal();
        player.selectBeatById(beat.id, true);
        updateBeatCategoryCounts();
        showToast(`Beat „${beat.title}“ zur Bibliothek hinzugefügt!`, "success");
      } catch (err) {
        console.error(err);
        showToast("Fehler beim Speichern des Beats.", "error");
      } finally {
        btn.textContent = "Zur Bibliothek hinzufügen & abspielen";
        btn.disabled = false;
      }
    });

    // Stats Modal
    $("#btnCloseStatsModal").addEventListener("click", closeStatsModal);
    $("#statsModal").addEventListener("click", (e) => {
      if (e.target === $("#statsModal")) closeStatsModal();
    });
    $("#btnResetSessionStats").addEventListener("click", () => {
      state.stats = { combo: 0, bestCombo: 0, streak: 0, wordsUsed: 0, challengesCompleted: 0 };
      persist();
      renderComboHud(false);
      openStatsModal();
      showToast("Session-Statistik zurückgesetzt.", "info");
    });

    // Settings Drawer Tabs
    $$(".drawer-tab").forEach(tab => {
      tab.addEventListener("click", () => switchSettingsTab(tab.dataset.tab));
    });

    // Settings Form Controls
    $("#settingMode").addEventListener("change", (e) => setMode(e.target.value));
    $("#settingDifficulty").addEventListener("change", (e) => {
      state.difficulty = e.target.value;
      persist();
      refillWordDeck(currentWordEntry?.id);
      nextWord({ markUsed: false });
      showToast(`Schwierigkeit: ${e.target.options[e.target.selectedIndex].text}`, "info");
    });

    $("#settingInterval").addEventListener("input", (e) => setIntervalSeconds(parseInt(e.target.value, 10)));

    $("#settingThemeDuration").addEventListener("input", (e) => {
      const val = parseInt(e.target.value, 10);
      state.themeDurationSec = val;
      $("#settingThemeDurationVal").textContent = `${val} Sek.`;
      themeTotalMs = val * 1000;
      themeRemainingMs = Math.min(themeRemainingMs, themeTotalMs);
      persist();
    });

    $("#settingThemeWordInterval").addEventListener("input", (e) => {
      const val = parseInt(e.target.value, 10);
      state.themeAutoWordSec = val;
      $("#settingThemeWordIntervalVal").textContent = `${val} Sek.`;
      if (state.mode === "theme") resetWordTimer();
      persist();
    });

    $("#settingThemeAutoWord").addEventListener("change", (e) => {
      state.themeAutoWord = e.target.checked;
      persist();
    });

    $("#settingSpeech").addEventListener("change", (e) => {
      if (e.target.checked !== state.speechEnabled) toggleSpeechRecognition();
    });

    $("#settingHideRhymes").addEventListener("change", (e) => {
      if (e.target.checked !== state.hideRhymes) toggleHideRhymes();
    });

    $("#settingShowChallenge").addEventListener("change", (e) => {
      state.showChallenge = e.target.checked;
      persist();
      renderChallengeCard(false);
    });

    $("#settingShowCombo").addEventListener("change", (e) => {
      state.showComboHud = e.target.checked;
      persist();
      renderComboHud(false);
    });

    $("#settingMixAll").addEventListener("change", (e) => {
      state.mixAllCategories = e.target.checked;
      persist();
      refillWordDeck(currentWordEntry?.id);
      renderCategoriesGrid();
    });

    $("#btnSelectAllCats").addEventListener("click", () => {
      state.mixAllCategories = false;
      state.selectedCategories = getAllCategories().map(c => c.id);
      persist();
      refillWordDeck(currentWordEntry?.id);
      syncSettingsUi();
    });

    $("#btnSelectCoreCats").addEventListener("click", () => {
      state.mixAllCategories = false;
      state.selectedCategories = ["traum", "gefuehle", "strasse", "luxus", "dunkelheit", "natur"];
      persist();
      refillWordDeck(currentWordEntry?.id);
      syncSettingsUi();
    });

    $("#settingBeatCategory").addEventListener("change", (e) => selectBeatCategory(e.target.value));

    // Eigene Kategorie erstellen
    $("#formAddCategory").addEventListener("submit", (e) => {
      e.preventDefault();
      const input = $("#newCategoryName");
      const name = input.value.trim();
      if (!name) return;
      const id = "custom_cat_" + Date.now();
      state.customCategories.push({ id, name, subtitle: "Eigene Themenwelt", isCustom: true });
      if (!state.selectedCategories.includes(id)) {
        state.selectedCategories.push(id);
      }
      persist();
      input.value = "";
      syncSettingsUi();
      $("#customWordCategory").value = id;
      showToast(`Kategorie „${name}“ erstellt!`, "success");
    });

    // Eigenes Wort hinzufügen
    $("#formAddWord").addEventListener("submit", (e) => {
      e.preventDefault();
      const word = $("#customWordText").value.trim();
      if (!word) return;
      const categoryId = $("#customWordCategory").value;
      const difficulty = $("#customWordDiff").value;
      const assocRaw = $("#customWordAssoc").value.trim();
      const rhymesRaw = $("#customWordRhymes").value.trim();

      const assoc = assocRaw ? assocRaw.split(",").map(s => s.trim()).filter(Boolean) : [];
      const pureRhymes = rhymesRaw ? rhymesRaw.split(",").map(s => s.trim()).filter(Boolean) : [];

      state.customWords.unshift({
        id: "cw_" + Date.now() + "_" + Math.random().toString(36).slice(2, 5),
        word,
        categoryId,
        difficulty,
        assoc,
        rhymes: { pure: pureRhymes, multi: [], slant: [] }
      });
      persist();
      $("#customWordText").value = "";
      $("#customWordAssoc").value = "";
      $("#customWordRhymes").value = "";
      refillWordDeck(currentWordEntry?.id);
      syncSettingsUi();
      showToast(`Wort „${word}“ hinzugefügt!`, "success");
    });

    // Einstellungen zurücksetzen
    $("#btnResetAllSettings").addEventListener("click", () => {
      if (!confirm("Alle Einstellungen (außer eigenen Beats) auf Standard zurücksetzen?")) return;
      const preservedYtBeats = [...(state.youtubeBeats || [])];
      state = window.RapStorage.resetSettings(defaultCatIds);
      state.youtubeBeats = preservedYtBeats;
      persist();
      player.setCategory(state.beatCategory, false);
      player.setVolume(state.volume);
      if (speech) speech.stop();
      setMode(state.mode);
      renderComboHud(false);
      renderChallengeCard(false);
      syncSettingsUi();
      showToast("Einstellungen zurückgesetzt.", "info");
    });

    // Tastatursteuerung
    document.addEventListener("keydown", (e) => {
      const tag = (e.target.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || e.target.isContentEditable) {
        if (e.key === "Escape") {
          e.target.blur();
          closeSettings();
          closeUploadModal();
          closeStatsModal();
        }
        return;
      }

      if (e.code === "Space") {
        e.preventDefault();
        player.togglePlay();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        nextWord({ markUsed: false });
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        prevWord();
      } else if (e.key === "Enter") {
        e.preventDefault();
        nextWord({ markUsed: true });
      } else if (e.key === "f" || e.key === "F") {
        e.preventDefault();
        toggleFullscreen();
      } else if (e.key === "r" || e.key === "R") {
        e.preventDefault();
        nextChallenge(false);
      } else if (e.key === "m" || e.key === "M") {
        e.preventDefault();
        toggleSpeechRecognition();
      } else if (e.key === "v" || e.key === "V") {
        e.preventDefault();
        toggleFreestyleRecording();
      } else if (e.key === "h" || e.key === "H") {
        if (state.mode === "rhyme") {
          e.preventDefault();
          toggleHideRhymes();
        }
      } else if (e.key === "Escape") {
        closeSettings();
        closeUploadModal();
        closeStatsModal();
        closeRecordingsModal();
      }
    });
  }

  // --- Bootstrap ---
  async function init() {
    // SVG Ring initialisieren
    const ringProgress = $("#ringProgress");
    if (ringProgress) {
      ringProgress.style.strokeDasharray = RING_CIRCUMFERENCE.toFixed(2);
      ringProgress.style.strokeDashoffset = "0";
    }

    // Beat Player starten
    player = new window.RapAudioPlayer.BeatPlayer({
      category: state.beatCategory,
      shuffle: state.shuffleBeats,
      repeatOne: state.repeatOneBeat,
      volume: state.volume,
      onUpdate: renderPlayerStatus,
      onLibraryChange: () => {
        updateBeatCategoryCounts();
        renderBeatLibraryList();
      },
      onYouTubeListChange: (ytList) => {
        state.youtubeBeats = ytList.map(b => ({
          id: b.id,
          title: b.title,
          category: b.category,
          bpm: b.bpm,
          duration: b.duration,
          youtubeId: b.youtubeId,
          youtubeUrl: b.youtubeUrl,
          thumbnail: b.thumbnail,
          peaks: b.peaks,
          sourceType: "youtube",
          isCustom: true
        }));
        persist();
      },
      onPlayStateChange: (playing) => {
        if (rhymeGame) rhymeGame.renderToolbar();
        if (!state.autoRecordWithBeat || !recorder) return;
        if (playing && !recorder.isRecording && !recorder.isEncoding) {
          startFreestyleRecording(true);
        } else if (!playing && recorder.isRecording && autoStartedRecording) {
          stopFreestyleRecording();
        }
      },
      onBeforeBeatEnded: () => {
        if (rhymeGame && state.mode === "game") {
          return rhymeGame.handleBeatEnded();
        }
        return false;
      },
      onBeatChange: () => {
        if (rhymeGame) rhymeGame.onBeatChanged();
      },
      onError: (msg) => showToast(msg, "error")
    });

    // The Rhyme Game Controller initialisieren
    rhymeGame = new window.RapRhymeGame.RhymeGameController({
      getPlayer: () => player,
      getDifficulty: () => state.difficulty,
      onWordHit: (word) => {
        state.stats.combo += 1;
        state.stats.streak += 1;
        state.stats.wordsUsed += 1;
        if (state.stats.combo > state.stats.bestCombo) state.stats.bestCombo = state.stats.combo;
        persist();
        renderComboHud(true);
        if (recorder && recorder.isRecording) {
          recorder.addWordToTake(word);
        }
      },
      onFinish: (summary) => {
        showToast(`Rhyme Game fertig! ${summary.bars} Takte • ${summary.pairs} AABB-Paare!`, "success");
      }
    });
    rhymeGame.mount({
      boardWrap: $("#rgBoardWrap"),
      grid: $("#rgGrid"),
      ball: $("#rgBall"),
      bpmVal: $("#rgBpmVal"),
      halfTimeBtn: $("#btnRgHalfTime"),
      startBtn: $("#btnRgStart"),
      barStat: $("#rgBarStat"),
      finishOverlay: $("#rgFinishOverlay"),
      finishSummary: $("#rgFinishSummary")
    });

    // Freestyle-MP3-Recorder initialisieren
    recorder = new window.RapRecorder.FreestyleRecorder({
      onStateChange: renderRecorderUi,
      onSaved: (record) => {
        savedRecordings.unshift(record);
        updateRecordingsBadge();
        renderRecordingsList();
        showToast(`Freestyle als MP3 gespeichert (${formatTime(record.duration)})! Klicke oben auf „MP3s“ zum Download.`, "success");
      },
      onError: (msg) => showToast(msg, "error")
    });

    // Sprachsteuerung initialisieren
    speech = new window.RapSpeechEngine.SpeechController({
      onTranscript: handleSpeechTranscript,
      onStatusChange: (s) => {
        micStatus = s;
        if (!s.active && !speech.shouldRun && state.speechEnabled) {
          state.speechEnabled = false;
          persist();
        }
        updateMicUi();
        renderModeControls();
      },
      onLevelChange: (lvl) => updateMicUi(lvl),
      onError: (msg) => showToast(msg, "error")
    });

    // Falls Nutzer Sprache aktiviert hatte, nicht ungefragt Mic starten beim Laden ohne Klick
    if (state.speechEnabled) {
      state.speechEnabled = false;
      persist();
    }

    buildTopBeatMenu();
    bindEvents();
    await player.initCustomBeats(state.youtubeBeats || []);
    await loadSavedRecordings();

    // Ersten Start-Zustand laden: starte mit „Traum“ als ikonischem Eröffnungswort falls im Pool, sonst zufällig!
    refillWordDeck(null);
    const traumIdx = wordDeck.findIndex(w => w.word === "Traum");
    if (traumIdx > 0) {
      const [traumEntry] = wordDeck.splice(traumIdx, 1);
      wordDeck.unshift(traumEntry);
    }

    nextWord({ markUsed: false });
    nextChallenge(false);
    setMode(state.mode);
    renderComboHud(false);
    updateMicUi();

    lastFrameTime = performance.now();
    requestAnimationFrame(animationLoop);
  }

  document.addEventListener("DOMContentLoaded", init);
})();
