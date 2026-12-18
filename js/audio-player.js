// Integrierter Automatischer Beat-Player für lokale MP3s, hochgeladene Audiodateien UND YouTube-Links
// (Zufallsauswahl ohne direkte Wiederholung, Kategorien, Waveform-Scrubber, Live-Spektrum & YouTube IFrame API)
window.RapAudioPlayer = (function () {
  const BEAT_CATEGORIES = ["Alle", "Boom Bap", "Trap", "Drill", "Oldschool", "Lo-Fi", "Melodic", "Sad", "YouTube", "Eigene"];

  // Extrahiert eine 11-stellige YouTube-Video-ID aus allen gängigen YouTube-URLs
  function extractYouTubeId(input) {
    const raw = String(input || "").trim();
    if (!raw) return null;

    // Direkte 11-stellige Video-ID
    if (/^[a-zA-Z0-9_-]{11}$/.test(raw)) return raw;

    try {
      const normalized = /^https?:\/\//i.test(raw) ? raw : "https://" + raw;
      const url = new URL(normalized);
      const host = url.hostname.replace(/^www\./i, "").toLowerCase();

      if (host === "youtu.be") {
        const id = url.pathname.split("/").filter(Boolean)[0];
        return id && /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
      }

      if (host.endsWith("youtube.com") || host === "youtube-nocookie.com") {
        const vParam = url.searchParams.get("v");
        if (vParam && /^[a-zA-Z0-9_-]{11}$/.test(vParam)) return vParam;

        const parts = url.pathname.split("/").filter(Boolean);
        // /embed/ID, /shorts/ID, /live/ID, /v/ID
        if (parts.length >= 2 && ["embed", "shorts", "live", "v"].includes(parts[0])) {
          const id = parts[1];
          return /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
        }
      }
    } catch (err) {
      // Fallback per Regex
      const match = raw.match(/(?:v=|youtu\.be\/|embed\/|shorts\/|live\/)([a-zA-Z0-9_-]{11})/);
      if (match) return match[1];
    }
    return null;
  }

  function guessGenreFromTitle(title) {
    const t = String(title || "").toLowerCase();
    if (/boom\s*bap|boombap|90s|east\s*coast|mpc|jazz\s*hop/.test(t)) return "Boom Bap";
    if (/drill|uk\s*drill|ny\s*drill|berlin\s*drill/.test(t)) return "Drill";
    if (/lo[\s-]*fi|lofi|chillhop|chill\s*beat|study/.test(t)) return "Lo-Fi";
    if (/old\s*school|oldschool|g[\s-]*funk|west\s*coast|golden\s*era/.test(t)) return "Oldschool";
    if (/sad|heartbreak|emotional|depress|lonely|pain|tears|crying|emo\s*rap/.test(t)) return "Sad";
    if (/melodic|guitar|piano\s*beat|juice|polo/.test(t)) return "Melodic";
    if (/trap|808|hard\s*beat|dark\s*beat|type\s*beat/.test(t)) return "Trap";
    return "YouTube";
  }

  function extractBpmFromTitle(title) {
    const match = String(title || "").match(/(\d{2,3})\s*bpm/i);
    if (!match) return 0;
    const val = parseInt(match[1], 10);
    return val >= 50 && val <= 220 ? val : 0;
  }

  // Lädt Titel & Autor eines YouTube-Videos ohne API-Key über oEmbed
  async function fetchYouTubeMetadata(youtubeId) {
    const watchUrl = `https://www.youtube.com/watch?v=${youtubeId}`;
    const endpoints = [
      `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`,
      `https://noembed.com/embed?url=${encodeURIComponent(watchUrl)}`
    ];

    for (const ep of endpoints) {
      try {
        const res = await fetch(ep);
        if (!res.ok) continue;
        const data = await res.json();
        if (data && data.title) {
          return {
            title: data.title.trim(),
            author: (data.author_name || "").trim(),
            bpm: extractBpmFromTitle(data.title),
            category: guessGenreFromTitle(data.title),
            thumbnail: `https://i.ytimg.com/vi/${youtubeId}/hqdefault.jpg`
          };
        }
      } catch (e) {
        // nächsten Endpoint versuchen
      }
    }

    return {
      title: "",
      author: "",
      bpm: 0,
      category: "YouTube",
      thumbnail: `https://i.ytimg.com/vi/${youtubeId}/hqdefault.jpg`
    };
  }

  // Einmaliger Loader für die offizielle YouTube IFrame Player API
  let ytApiPromise = null;
  function loadYouTubeApi() {
    if (window.YT && window.YT.Player) return Promise.resolve(window.YT);
    if (ytApiPromise) return ytApiPromise;

    ytApiPromise = new Promise((resolve, reject) => {
      const prevReady = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => {
        if (typeof prevReady === "function") prevReady();
        resolve(window.YT);
      };

      const existing = document.querySelector('script[src*="youtube.com/iframe_api"]');
      if (!existing) {
        const tag = document.createElement("script");
        tag.src = "https://www.youtube.com/iframe_api";
        tag.async = true;
        tag.onerror = () => reject(new Error("YouTube Player API konnte nicht geladen werden."));
        document.head.appendChild(tag);
      }

      // Sicherheits-Timeout (10s)
      setTimeout(() => {
        if (window.YT && window.YT.Player) resolve(window.YT);
      }, 10000);
    });
    return ytApiPromise;
  }

  class BeatPlayer {
    constructor(options = {}) {
      this.onUpdate = options.onUpdate || (() => {});
      this.onLibraryChange = options.onLibraryChange || (() => {});
      this.onError = options.onError || (() => {});
      this.onYouTubeListChange = options.onYouTubeListChange || (() => {});
      this.onPlayStateChange = options.onPlayStateChange || (() => {});
      this.onBeforeBeatEnded = options.onBeforeBeatEnded || (() => false);
      this.onBeatChange = options.onBeatChange || (() => {});

      // HTML5 Audio für lokale MP3s & hochgeladene Dateien
      this.audio = new Audio();
      this.audio.preload = "auto";

      // Web Audio Analyser (nur bei http/https oder blob-URLs aktivieren)
      this.audioCtx = null;
      this.analyser = null;
      this.mediaSource = null;
      this.beatStreamDest = null;
      this.freqData = null;
      this.canUseWebAudio = window.location.protocol !== "file:";

      // YouTube IFrame Player State
      this.ytPlayer = null;
      this.ytReady = false;
      this.ytInitStarted = false;
      this.ytPollTimer = null;
      this.ytPendingLoad = null;
      this.ytCurrentTime = 0;
      this.ytDuration = 0;

      this.builtinBeats = (window.RAP_BEATS_LIBRARY || []).map(b => ({
        ...b,
        sourceType: "audio",
        isCustom: false
      }));
      this.customBeats = [];
      this.youtubeBeats = [];
      this.objectUrls = new Map();

      this.category = options.category || "Alle";
      this.shuffle = options.shuffle !== undefined ? options.shuffle : true;
      this.repeatOne = !!options.repeatOne;
      this.volume = options.volume !== undefined ? options.volume : 0.8;
      this.muted = false;
      this.audio.volume = this.volume;

      this.currentBeat = null;
      this.history = [];
      this.historyIndex = -1;
      this.recentBag = [];
      this.isPlaying = false;

      this._bindAudioEvents();
    }

    _isYouTubeBeat(beat) {
      return !!(beat && beat.sourceType === "youtube" && beat.youtubeId);
    }

    _bindAudioEvents() {
      this.audio.addEventListener("play", () => {
        if (this._isYouTubeBeat(this.currentBeat)) return;
        this.isPlaying = true;
        this._ensureWebAudio();
        this.onPlayStateChange(true, this.currentBeat);
        this.onUpdate(this.getStatus());
      });

      this.audio.addEventListener("pause", () => {
        if (this._isYouTubeBeat(this.currentBeat)) return;
        this.isPlaying = false;
        this.onPlayStateChange(false, this.currentBeat);
        this.onUpdate(this.getStatus());
      });

      this.audio.addEventListener("timeupdate", () => {
        if (this._isYouTubeBeat(this.currentBeat)) return;
        this.onUpdate(this.getStatus());
      });

      this.audio.addEventListener("loadedmetadata", () => {
        if (this._isYouTubeBeat(this.currentBeat)) return;
        if (this.currentBeat && Number.isFinite(this.audio.duration) && this.audio.duration > 0) {
          this.currentBeat.duration = this.audio.duration;
        }
        this.onUpdate(this.getStatus());
      });

      this.audio.addEventListener("ended", () => {
        if (this._isYouTubeBeat(this.currentBeat)) return;
        this._handleTrackEnded();
      });

      this.audio.addEventListener("error", () => {
        if (this._isYouTubeBeat(this.currentBeat)) return;
        const name = this.currentBeat ? this.currentBeat.title : "Beat";
        this.onError(`Audio konnte nicht geladen werden (${name}).`);
      });
    }

    _handleTrackEnded() {
      if (this.onBeforeBeatEnded(this.currentBeat)) {
        this.isPlaying = false;
        this.onPlayStateChange(false, this.currentBeat);
        this.onUpdate(this.getStatus());
        return;
      }
      if (this.repeatOne && this.currentBeat) {
        if (this._isYouTubeBeat(this.currentBeat) && this.ytPlayer && this.ytReady) {
          this.ytPlayer.seekTo(0, true);
          this.ytPlayer.playVideo();
        } else {
          this.audio.currentTime = 0;
          this.audio.play().catch(() => {});
        }
      } else {
        this.next(true);
      }
    }

    _ensureWebAudio() {
      if (!this.canUseWebAudio) return;
      try {
        if (!this.audioCtx) {
          const Ctx = window.AudioContext || window.webkitAudioContext;
          if (!Ctx) return;
          this.audioCtx = new Ctx();
          this.analyser = this.audioCtx.createAnalyser();
          this.analyser.fftSize = 64;
          this.analyser.smoothingTimeConstant = 0.78;
          this.freqData = new Uint8Array(this.analyser.frequencyBinCount);
          this.mediaSource = this.audioCtx.createMediaElementSource(this.audio);
          this.mediaSource.connect(this.analyser);
          this.analyser.connect(this.audioCtx.destination);
          this.beatStreamDest = this.audioCtx.createMediaStreamDestination();
          this.mediaSource.connect(this.beatStreamDest);
        }
        if (this.audioCtx.state === "suspended") {
          this.audioCtx.resume().catch(() => {});
        }
      } catch (err) {
        this.canUseWebAudio = false;
      }
    }

    getBeatCaptureStream() {
      if (this._isYouTubeBeat(this.currentBeat)) return null;
      this._ensureWebAudio();
      return this.beatStreamDest ? this.beatStreamDest.stream : null;
    }

    async _ensureYouTubePlayer() {
      if (this.ytReady && this.ytPlayer) return;
      if (this.ytInitStarted) return;
      this.ytInitStarted = true;

      try {
        const YT = await loadYouTubeApi();
        let host = document.getElementById("ytPlayerHost");
        if (!host) {
          host = document.createElement("div");
          host.id = "ytPlayerHost";
          host.className = "yt-hidden-host";
          document.body.appendChild(host);
        }

        const inner = document.createElement("div");
        inner.id = "ytPlayerFrame";
        host.innerHTML = "";
        host.appendChild(inner);

        const originParam = window.location.protocol.startsWith("http") ? window.location.origin : undefined;

        this.ytPlayer = new YT.Player("ytPlayerFrame", {
          width: "240",
          height: "135",
          playerVars: {
            autoplay: 0,
            controls: 0,
            disablekb: 1,
            fs: 0,
            iv_load_policy: 3,
            modestbranding: 1,
            playsinline: 1,
            rel: 0,
            ...(originParam ? { origin: originParam } : {})
          },
          events: {
            onReady: () => {
              this.ytReady = true;
              this._applyYouTubeVolume();
              if (this.ytPendingLoad) {
                const { videoId, autoPlay } = this.ytPendingLoad;
                this.ytPendingLoad = null;
                this._loadYouTubeVideo(videoId, autoPlay);
              }
            },
            onStateChange: (event) => {
              if (!this._isYouTubeBeat(this.currentBeat)) return;
              const st = event.data;
              if (st === YT.PlayerState.PLAYING) {
                this.isPlaying = true;
                const d = this.ytPlayer.getDuration?.() || 0;
                if (d > 0) {
                  this.ytDuration = d;
                  if (this.currentBeat) this.currentBeat.duration = d;
                }
                this._startYtPolling();
                this.onPlayStateChange(true, this.currentBeat);
                this.onUpdate(this.getStatus());
              } else if (st === YT.PlayerState.PAUSED) {
                this.isPlaying = false;
                this._stopYtPolling();
                this.onPlayStateChange(false, this.currentBeat);
                this.onUpdate(this.getStatus());
              } else if (st === YT.PlayerState.ENDED) {
                this.isPlaying = false;
                this._stopYtPolling();
                this._handleTrackEnded();
              } else if (st === YT.PlayerState.CUED) {
                const d = this.ytPlayer.getDuration?.() || 0;
                if (d > 0) {
                  this.ytDuration = d;
                  if (this.currentBeat) this.currentBeat.duration = d;
                }
                this.onUpdate(this.getStatus());
              }
            },
            onError: (event) => {
              if (!this._isYouTubeBeat(this.currentBeat)) return;
              const code = event.data;
              const name = this.currentBeat?.title || "YouTube-Beat";
              this.isPlaying = false;
              this._stopYtPolling();
              if (code === 101 || code === 150) {
                this.onError(`„${name}“ erlaubt kein Einbetten auf Websites (YouTube-Einstellung des Uploaders).`);
              } else if (code === 100) {
                this.onError(`YouTube-Video „${name}“ wurde nicht gefunden oder ist privat.`);
              } else {
                this.onError(`YouTube-Beat „${name}“ konnte nicht abgespielt werden (Fehler ${code}).`);
              }
              this.onUpdate(this.getStatus());
            }
          }
        });
      } catch (err) {
        this.ytInitStarted = false;
        this.onError("YouTube-Player konnte nicht geladen werden (Internetverbindung prüfen).");
      }
    }

    _loadYouTubeVideo(videoId, autoPlay) {
      if (!this.ytReady || !this.ytPlayer) {
        this.ytPendingLoad = { videoId, autoPlay };
        this._ensureYouTubePlayer();
        return;
      }
      this.ytCurrentTime = 0;
      this.ytDuration = this.currentBeat?.duration || 0;
      this._applyYouTubeVolume();
      if (autoPlay) {
        this.ytPlayer.loadVideoById({ videoId, startSeconds: 0 });
      } else {
        this.ytPlayer.cueVideoById({ videoId, startSeconds: 0 });
      }
    }

    _applyYouTubeVolume() {
      if (!this.ytReady || !this.ytPlayer) return;
      try {
        if (this.muted || this.volume === 0) {
          this.ytPlayer.mute();
        } else {
          this.ytPlayer.unMute();
          this.ytPlayer.setVolume(Math.round(this.volume * 100));
        }
      } catch (e) {}
    }

    _startYtPolling() {
      this._stopYtPolling();
      this.ytPollTimer = setInterval(() => {
        if (!this.ytReady || !this.ytPlayer || !this._isYouTubeBeat(this.currentBeat)) return;
        try {
          const ct = this.ytPlayer.getCurrentTime?.() || 0;
          const dur = this.ytPlayer.getDuration?.() || 0;
          this.ytCurrentTime = ct;
          if (dur > 0) {
            this.ytDuration = dur;
            if (this.currentBeat) this.currentBeat.duration = dur;
          }
          this.onUpdate(this.getStatus());
        } catch (e) {}
      }, 220);
    }

    _stopYtPolling() {
      if (this.ytPollTimer) {
        clearInterval(this.ytPollTimer);
        this.ytPollTimer = null;
      }
    }

    async initCustomBeats(savedYoutubeBeats = []) {
      // 1. Gespeicherte YouTube-Beats aus LocalStorage übernehmen
      this.youtubeBeats = (savedYoutubeBeats || []).map(b => ({
        ...b,
        sourceType: "youtube",
        isCustom: true,
        peaks: b.peaks || this._generateFallbackPeaks(b.youtubeId || b.id)
      }));

      // Falls schon YouTube-Beats existieren, API direkt im Hintergrund vorladen
      if (this.youtubeBeats.length > 0) {
        this._ensureYouTubePlayer();
      }

      // 2. Hochgeladene lokale Audiodateien aus IndexedDB laden
      const saved = await window.RapStorage.loadCustomBeats();
      this.customBeats = saved.map(rec => {
        const url = URL.createObjectURL(rec.blob);
        this.objectUrls.set(rec.id, url);
        return {
          id: rec.id,
          title: rec.title,
          category: rec.category || "Eigene",
          bpm: rec.bpm || 0,
          duration: rec.duration || 0,
          src: url,
          peaks: rec.peaks || this._generateFallbackPeaks(rec.id),
          sourceType: "audio",
          isCustom: true
        };
      });

      this.onLibraryChange(this.getAllBeats());

      // Initialen Beat laden
      if (!this.currentBeat) {
        const pool = this.getFilteredBeats();
        if (pool.length > 0) {
          const initial = this.category === "Alle" ? pool[0] : this._pickNextRandomBeat(pool);
          this.loadBeat(initial, false, true);
        }
      }
    }

    getAllBeats() {
      // Eigene YouTube-Beats & hochgeladene Beats stehen oben, gefolgt von den lokalen Studio-Beats
      return [...this.youtubeBeats, ...this.customBeats, ...this.builtinBeats];
    }

    getFilteredBeats() {
      const all = this.getAllBeats();
      if (this.category === "Alle") return all;
      if (this.category === "YouTube") return this.youtubeBeats;
      if (this.category === "Eigene") return [...this.youtubeBeats, ...this.customBeats];
      return all.filter(b => b.category.toLowerCase() === this.category.toLowerCase());
    }

    setCategory(category, autoSwitchIfNeeded = false) {
      this.category = category;
      this.recentBag = [];
      const pool = this.getFilteredBeats();
      if (pool.length > 0) {
        const currentStillInPool = this.currentBeat && pool.some(b => b.id === this.currentBeat.id);
        if (!currentStillInPool || autoSwitchIfNeeded) {
          const wasPlaying = this.isPlaying;
          const nextBeat = this._pickNextRandomBeat(pool);
          this.loadBeat(nextBeat, wasPlaying, true);
        }
      }
      this.onUpdate(this.getStatus());
    }

    setShuffle(val) {
      this.shuffle = !!val;
      this.onUpdate(this.getStatus());
    }

    setRepeatOne(val) {
      this.repeatOne = !!val;
      this.onUpdate(this.getStatus());
    }

    setVolume(vol) {
      this.volume = Math.max(0, Math.min(1, Number(vol)));
      this.muted = this.volume === 0;
      this.audio.volume = this.volume;
      this._applyYouTubeVolume();
      this.onUpdate(this.getStatus());
    }

    toggleMute() {
      if (this.muted || this.audio.volume === 0) {
        this.muted = false;
        this.audio.volume = this.volume > 0 ? this.volume : 0.7;
      } else {
        this.muted = true;
        this.audio.volume = 0;
      }
      this._applyYouTubeVolume();
      this.onUpdate(this.getStatus());
    }

    _pickNextRandomBeat(pool) {
      if (!pool.length) return null;
      if (pool.length === 1) return pool[0];

      const currentId = this.currentBeat ? this.currentBeat.id : null;
      let available = pool.filter(b => b.id !== currentId && !this.recentBag.includes(b.id));
      if (available.length === 0) {
        this.recentBag = currentId ? [currentId] : [];
        available = pool.filter(b => b.id !== currentId);
      }
      const chosen = available[Math.floor(Math.random() * available.length)];
      this.recentBag.push(chosen.id);
      return chosen;
    }

    loadBeat(beat, autoPlay = false, pushHistory = true) {
      if (!beat) return;

      // Vorherigen Player sauber pausieren, damit nie zwei Beats gleichzeitig laufen
      this._stopYtPolling();
      this.audio.pause();
      if (this.ytReady && this.ytPlayer) {
        try { this.ytPlayer.pauseVideo(); } catch (e) {}
      }

      this.currentBeat = beat;
      this.onBeatChange(beat);
      if (pushHistory) {
        if (this.historyIndex < this.history.length - 1) {
          this.history = this.history.slice(0, this.historyIndex + 1);
        }
        if (this.history[this.history.length - 1]?.id !== beat.id) {
          this.history.push(beat);
          this.historyIndex = this.history.length - 1;
        }
      }

      if (this._isYouTubeBeat(beat)) {
        this.isPlaying = false;
        this.ytCurrentTime = 0;
        this.ytDuration = beat.duration || 0;
        this._loadYouTubeVideo(beat.youtubeId, autoPlay);
        this.onUpdate(this.getStatus());
      } else {
        this.audio.src = beat.src;
        this.audio.currentTime = 0;
        this.audio.load();
        if (autoPlay) {
          this.play();
        } else {
          this.isPlaying = false;
          this.onUpdate(this.getStatus());
        }
      }
    }

    selectBeatById(id, autoPlay = true) {
      const found = this.getAllBeats().find(b => b.id === id);
      if (found) {
        this.loadBeat(found, autoPlay, true);
      }
    }

    play() {
      if (!this.currentBeat) {
        const pool = this.getFilteredBeats();
        if (!pool.length) {
          this.onError("Keine Beats in dieser Kategorie vorhanden.");
          return;
        }
        this.loadBeat(this._pickNextRandomBeat(pool), true, true);
        return;
      }

      if (this._isYouTubeBeat(this.currentBeat)) {
        if (this.ytReady && this.ytPlayer) {
          this._applyYouTubeVolume();
          this.ytPlayer.playVideo();
        } else {
          this._loadYouTubeVideo(this.currentBeat.youtubeId, true);
        }
      } else {
        this._ensureWebAudio();
        const promise = this.audio.play();
        if (promise && typeof promise.catch === "function") {
          promise.catch(err => console.warn("Wiedergabe blockiert:", err));
        }
      }
    }

    pause() {
      if (this._isYouTubeBeat(this.currentBeat)) {
        if (this.ytReady && this.ytPlayer) {
          try { this.ytPlayer.pauseVideo(); } catch (e) {}
        }
        this.isPlaying = false;
        this._stopYtPolling();
        this.onUpdate(this.getStatus());
      } else {
        this.audio.pause();
      }
    }

    togglePlay() {
      if (this.isPlaying) {
        this.pause();
      } else {
        this.play();
      }
    }

    next(autoPlay = true) {
      const pool = this.getFilteredBeats();
      if (!pool.length) return;

      if (this.historyIndex < this.history.length - 1) {
        const candidate = this.history[this.historyIndex + 1];
        if (pool.some(b => b.id === candidate.id)) {
          this.historyIndex++;
          this.loadBeat(candidate, autoPlay, false);
          return;
        }
      }

      let nextBeat;
      if (this.shuffle) {
        nextBeat = this._pickNextRandomBeat(pool);
      } else {
        const idx = pool.findIndex(b => b.id === this.currentBeat?.id);
        nextBeat = pool[(idx + 1) % pool.length];
      }
      this.loadBeat(nextBeat, autoPlay, true);
    }

    prev(autoPlay = true) {
      const curTime = this._isYouTubeBeat(this.currentBeat) ? this.ytCurrentTime : this.audio.currentTime;
      if (curTime > 3 && this.historyIndex <= 0) {
        this.seekToFraction(0);
        return;
      }
      if (this.historyIndex > 0) {
        this.historyIndex--;
        const prevBeat = this.history[this.historyIndex];
        this.loadBeat(prevBeat, autoPlay, false);
        return;
      }
      const pool = this.getFilteredBeats();
      if (!pool.length) return;
      const idx = pool.findIndex(b => b.id === this.currentBeat?.id);
      const prevIdx = idx <= 0 ? pool.length - 1 : idx - 1;
      this.loadBeat(pool[prevIdx], autoPlay, true);
    }

    seekToFraction(fraction) {
      const clamped = Math.max(0, Math.min(1, fraction));
      if (this._isYouTubeBeat(this.currentBeat)) {
        const dur = this.ytDuration || (this.ytPlayer?.getDuration?.() || 0);
        if (!dur) return;
        const target = clamped * dur;
        this.ytCurrentTime = target;
        if (this.ytReady && this.ytPlayer) {
          this.ytPlayer.seekTo(target, true);
        }
        this.onUpdate(this.getStatus());
        return;
      }
      const dur = this.audio.duration || (this.currentBeat ? this.currentBeat.duration : 0);
      if (!dur || !Number.isFinite(dur)) return;
      this.audio.currentTime = clamped * dur;
      this.onUpdate(this.getStatus());
    }

    // YouTube-Beat hinzufügen (wird sofort sichtbar & über LocalStorage gespeichert)
    addYouTubeBeat({ url, youtubeId, title, category, bpm, thumbnail }) {
      const vid = youtubeId || extractYouTubeId(url);
      if (!vid) {
        throw new Error("Ungültiger YouTube-Link.");
      }

      // Duplikat prüfen: falls derselbe YouTube-Beat schon existiert, direkt zurückgeben
      const existing = this.youtubeBeats.find(b => b.youtubeId === vid);
      if (existing) {
        return { beat: existing, alreadyExists: true };
      }

      const id = "yt_" + vid + "_" + Date.now().toString(36);
      const cleanTitle = (title || `YouTube Beat (${vid})`).trim();
      const beatObj = {
        id,
        title: cleanTitle,
        category: category || "YouTube",
        bpm: parseInt(bpm, 10) || 0,
        duration: 0,
        youtubeId: vid,
        youtubeUrl: `https://www.youtube.com/watch?v=${vid}`,
        thumbnail: thumbnail || `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
        peaks: this._generateFallbackPeaks(vid),
        sourceType: "youtube",
        isCustom: true
      };

      this.youtubeBeats.unshift(beatObj);
      this._ensureYouTubePlayer();
      this.onYouTubeListChange(this.youtubeBeats);
      this.onLibraryChange(this.getAllBeats());
      return { beat: beatObj, alreadyExists: false };
    }

    removeYouTubeBeat(id) {
      this.youtubeBeats = this.youtubeBeats.filter(b => b.id !== id);
      if (this.currentBeat && this.currentBeat.id === id) {
        const wasPlaying = this.isPlaying;
        this.pause();
        this.currentBeat = null;
        const pool = this.getFilteredBeats();
        if (pool.length) {
          this.loadBeat(this._pickNextRandomBeat(pool), wasPlaying, true);
        }
      }
      this.onYouTubeListChange(this.youtubeBeats);
      this.onLibraryChange(this.getAllBeats());
      this.onUpdate(this.getStatus());
    }

    // Eigene Audiodatei hochladen, Peaks berechnen und in IndexedDB speichern
    async addCustomBeat(file, metadata = {}) {
      const id = "custom_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7);
      const cleanName = (metadata.title || file.name.replace(/\.[^.]+$/, "")).trim() || "Eigener Beat";
      const category = metadata.category || "Eigene";
      const bpm = parseInt(metadata.bpm, 10) || 0;

      const { peaks, duration } = await this._analyzeFileAudio(file, id);

      const record = {
        id,
        title: cleanName,
        category,
        bpm,
        duration,
        peaks,
        blob: file
      };

      await window.RapStorage.saveCustomBeat(record);
      const url = URL.createObjectURL(file);
      this.objectUrls.set(id, url);

      const beatObj = {
        id,
        title: cleanName,
        category,
        bpm,
        duration,
        src: url,
        peaks,
        sourceType: "audio",
        isCustom: true
      };

      this.customBeats.unshift(beatObj);
      this.onLibraryChange(this.getAllBeats());
      return beatObj;
    }

    async removeCustomBeat(id) {
      const isYt = this.youtubeBeats.some(b => b.id === id);
      if (isYt) {
        this.removeYouTubeBeat(id);
        return;
      }

      await window.RapStorage.deleteCustomBeat(id);
      const url = this.objectUrls.get(id);
      if (url) {
        URL.revokeObjectURL(url);
        this.objectUrls.delete(id);
      }
      this.customBeats = this.customBeats.filter(b => b.id !== id);
      if (this.currentBeat && this.currentBeat.id === id) {
        const wasPlaying = this.isPlaying;
        this.pause();
        this.currentBeat = null;
        const pool = this.getFilteredBeats();
        if (pool.length) {
          this.loadBeat(this._pickNextRandomBeat(pool), wasPlaying, true);
        }
      }
      this.onLibraryChange(this.getAllBeats());
      this.onUpdate(this.getStatus());
    }

    async _analyzeFileAudio(file, seedId) {
      try {
        const arrayBuffer = await file.arrayBuffer();
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return { peaks: this._generateFallbackPeaks(seedId), duration: 0 };
        const tmpCtx = new Ctx();
        const decoded = await tmpCtx.decodeAudioData(arrayBuffer);
        const channel = decoded.getChannelData(0);
        const buckets = 72;
        const step = Math.max(1, Math.floor(channel.length / buckets));
        const rawPeaks = [];
        let maxP = 0.001;
        for (let b = 0; b < buckets; b++) {
          let sum = 0;
          const start = b * step;
          const end = Math.min(channel.length, start + step);
          const stride = Math.max(1, Math.floor((end - start) / 256));
          let count = 0;
          for (let i = start; i < end; i += stride) {
            sum += channel[i] * channel[i];
            count++;
          }
          const rms = Math.sqrt(sum / Math.max(1, count));
          rawPeaks.push(rms);
          if (rms > maxP) maxP = rms;
        }
        const peaks = rawPeaks.map(p => Math.max(10, Math.min(100, Math.round((p / maxP) * 90) + 10)));
        const duration = decoded.duration || 0;
        tmpCtx.close().catch(() => {});
        return { peaks, duration };
      } catch (err) {
        return { peaks: this._generateFallbackPeaks(seedId), duration: 0 };
      }
    }

    _generateFallbackPeaks(seed) {
      const peaks = [];
      let h = 2166136261;
      const s = String(seed || "beat");
      for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
      for (let i = 0; i < 72; i++) {
        h = Math.imul(h ^ (i * 31), 16777619);
        const n = Math.abs(h % 100);
        peaks.push(Math.max(16, Math.min(95, 22 + (n % 72))));
      }
      return peaks;
    }

    getSpectrumBars(count = 14) {
      if (!this.isPlaying) {
        return new Array(count).fill(0.12);
      }
      if (!this._isYouTubeBeat(this.currentBeat) && this.analyser && this.freqData && this.canUseWebAudio) {
        this.analyser.getByteFrequencyData(this.freqData);
        const bars = [];
        const len = Math.min(count, this.freqData.length);
        for (let i = 0; i < count; i++) {
          const idx = Math.floor((i / count) * len);
          bars.push(Math.max(0.14, this.freqData[idx] / 255));
        }
        return bars;
      }
      // BPM-synchronisierte Animation für YouTube-Beats & file://
      const bpm = (this.currentBeat && this.currentBeat.bpm) || 95;
      const t = (this._isYouTubeBeat(this.currentBeat) ? this.ytCurrentTime : this.audio.currentTime) || (performance.now() / 1000);
      const beatPhase = (t * (bpm / 60)) % 1;
      const pulse = Math.pow(1 - beatPhase, 2.2);
      const bars = [];
      for (let i = 0; i < count; i++) {
        const wave = 0.5 + 0.5 * Math.sin(t * 7.5 + i * 0.9);
        const centerWeight = 1 - Math.abs(i - count / 2) / (count * 0.75);
        bars.push(Math.max(0.15, Math.min(1, (0.25 + pulse * 0.55 + wave * 0.25) * centerWeight)));
      }
      return bars;
    }

    getStatus() {
      const isYt = this._isYouTubeBeat(this.currentBeat);
      const duration = isYt
        ? (this.ytDuration || (this.currentBeat ? this.currentBeat.duration : 0))
        : (Number.isFinite(this.audio.duration) && this.audio.duration > 0
            ? this.audio.duration
            : (this.currentBeat ? this.currentBeat.duration : 0));
      const currentTime = isYt ? this.ytCurrentTime : (this.audio.currentTime || 0);
      const progress = duration > 0 ? Math.min(1, currentTime / duration) : 0;

      return {
        beat: this.currentBeat,
        isYouTube: isYt,
        isPlaying: this.isPlaying,
        currentTime,
        duration,
        progress,
        volume: this.muted ? 0 : this.volume,
        muted: this.muted,
        category: this.category,
        shuffle: this.shuffle,
        repeatOne: this.repeatOne,
        filteredCount: this.getFilteredBeats().length,
        totalCount: this.getAllBeats().length
      };
    }
  }

  return {
    BeatPlayer,
    BEAT_CATEGORIES,
    extractYouTubeId,
    fetchYouTubeMetadata
  };
})();
