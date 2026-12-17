// Lokale Persistenz (LocalStorage für Einstellungen/Wörter + IndexedDB für eigene Beat-Audiodateien)
window.RapStorage = (function () {
  const SETTINGS_KEY = "rap_analyse_state_v1";
  const DB_NAME = "RapAnalyseBeatsDB";
  const DB_VERSION = 2;
  const STORE_NAME = "custom_beats";
  const RECORDINGS_STORE = "freestyle_recordings";

  const DEFAULT_STATE = {
    mode: "timer", // "stay" | "timer" | "endless" | "rhyme" | "theme"
    intervalSec: 15,
    themeDurationSec: 90,
    themeAutoWordSec: 12,
    themeAutoWord: true,
    endlessAutoSwitch: false,
    difficulty: "alle", // "alle" | "leicht" | "mittel" | "schwer"
    mixAllCategories: true,
    selectedCategories: [], // gefüllt mit allen Standard-Kategorien beim ersten Start
    beatCategory: "Alle",
    volume: 0.8,
    shuffleBeats: true,
    repeatOneBeat: false,
    speechEnabled: false,
    autoRecordWithBeat: false,
    recordMixBeat: false,
    hideRhymes: false,
    showChallenge: true,
    showComboHud: true,
    customCategories: [], // [{ id, name, subtitle, isCustom: true, words: [] }]
    customWords: [], // [{ id, word, categoryId, difficulty, assoc[], rhymes: {pure, multi, slant} }]
    youtubeBeats: [], // [{ id, title, category, bpm, duration, youtubeId, youtubeUrl, thumbnail, peaks, sourceType: "youtube", isCustom: true }]
    stats: {
      combo: 0,
      bestCombo: 0,
      streak: 0,
      wordsUsed: 0,
      challengesCompleted: 0
    }
  };

  function loadState(allDefaultCategoryIds) {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (!raw) {
        return {
          ...DEFAULT_STATE,
          selectedCategories: [...allDefaultCategoryIds],
          stats: { ...DEFAULT_STATE.stats }
        };
      }
      const parsed = JSON.parse(raw);
      const merged = {
        ...DEFAULT_STATE,
        ...parsed,
        stats: { ...DEFAULT_STATE.stats, ...(parsed.stats || {}) }
      };
      if (!Array.isArray(merged.selectedCategories) || merged.selectedCategories.length === 0) {
        merged.selectedCategories = [...allDefaultCategoryIds];
      }
      if (!Array.isArray(merged.customCategories)) merged.customCategories = [];
      if (!Array.isArray(merged.customWords)) merged.customWords = [];
      if (!Array.isArray(merged.youtubeBeats)) merged.youtubeBeats = [];
      return merged;
    } catch (err) {
      console.warn("LocalStorage Ladefehler:", err);
      return {
        ...DEFAULT_STATE,
        selectedCategories: [...allDefaultCategoryIds],
        stats: { ...DEFAULT_STATE.stats }
      };
    }
  }

  function saveState(state) {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(state));
    } catch (err) {
      console.warn("LocalStorage Speicherfehler:", err);
    }
  }

  function resetSettings(allDefaultCategoryIds) {
    localStorage.removeItem(SETTINGS_KEY);
    return loadState(allDefaultCategoryIds);
  }

  // --- IndexedDB für eigene hochgeladene Beats ---
  function openDB() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) {
        reject(new Error("IndexedDB nicht unterstützt"));
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains(RECORDINGS_STORE)) {
          db.createObjectStore(RECORDINGS_STORE, { keyPath: "id" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function saveCustomBeat(beatRecord) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(beatRecord);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function loadCustomBeats() {
    try {
      const db = await openDB();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readonly");
        const req = tx.objectStore(STORE_NAME).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      });
    } catch (err) {
      console.warn("IndexedDB Ladefehler:", err);
      return [];
    }
  }

  async function deleteCustomBeat(id) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  }

  // --- IndexedDB für gespeicherte Freestyle-MP3-Aufnahmen ---
  async function saveRecording(record) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(RECORDINGS_STORE, "readwrite");
      tx.objectStore(RECORDINGS_STORE).put(record);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function loadRecordings() {
    try {
      const db = await openDB();
      const all = await new Promise((resolve, reject) => {
        const tx = db.transaction(RECORDINGS_STORE, "readonly");
        const req = tx.objectStore(RECORDINGS_STORE).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      });
      return all.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    } catch (err) {
      console.warn("Aufnahmen Ladefehler:", err);
      return [];
    }
  }

  async function deleteRecording(id) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(RECORDINGS_STORE, "readwrite");
      tx.objectStore(RECORDINGS_STORE).delete(id);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  }

  return {
    DEFAULT_STATE,
    loadState,
    saveState,
    resetSettings,
    saveCustomBeat,
    loadCustomBeats,
    deleteCustomBeat,
    saveRecording,
    loadRecordings,
    deleteRecording
  };
})();
