// Web Speech API Spracherkennung + Live-Mikrofon-Pegelanzeige für Modus 1 ("Wort bleibt")
window.RapSpeechEngine = (function () {
  class SpeechController {
    constructor(options = {}) {
      this.onTranscript = options.onTranscript || (() => {});
      this.onStatusChange = options.onStatusChange || (() => {});
      this.onLevelChange = options.onLevelChange || (() => {});
      this.onError = options.onError || (() => {});

      const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      this.supported = !!SR;
      this.SpeechRecognitionCtor = SR;
      this.recognition = null;

      this.active = false;
      this.shouldRun = false;
      this.restartTimer = null;

      // Live-dB-Pegelmesser via getUserMedia
      this.micStream = null;
      this.micCtx = null;
      this.micAnalyser = null;
      this.micRaf = null;
      this.micData = null;
    }

    isSupported() {
      return this.supported;
    }

    start() {
      if (!this.supported) {
        this.onError("Spracherkennung wird in diesem Browser nicht unterstützt (Chrome/Edge empfohlen). Nutze Enter oder den Button „Benutzt“.");
        this.onStatusChange({ active: false, supported: false, listening: false });
        return false;
      }
      if (this.shouldRun) return true;

      this.shouldRun = true;
      this._startRecognition();
      this._startMicMeter();
      return true;
    }

    stop() {
      this.shouldRun = false;
      clearTimeout(this.restartTimer);
      if (this.recognition) {
        try {
          this.recognition.onend = null;
          this.recognition.stop();
        } catch (e) {}
        this.recognition = null;
      }
      this._stopMicMeter();
      this.active = false;
      this.onStatusChange({ active: false, supported: this.supported, listening: false });
    }

    toggle() {
      if (this.shouldRun) {
        this.stop();
        return false;
      } else {
        return this.start();
      }
    }

    _startRecognition() {
      if (!this.shouldRun || !this.SpeechRecognitionCtor) return;
      try {
        const rec = new this.SpeechRecognitionCtor();
        rec.lang = "de-DE";
        rec.continuous = true;
        rec.interimResults = true;
        rec.maxAlternatives = 3;

        rec.onstart = () => {
          this.active = true;
          this.onStatusChange({ active: true, supported: true, listening: true });
        };

        rec.onresult = (event) => {
          let recentChunk = "";
          const startIdx = Math.max(0, event.resultIndex);
          for (let i = startIdx; i < event.results.length; i++) {
            const res = event.results[i];
            for (let a = 0; a < res.length; a++) {
              recentChunk += " " + res[a].transcript;
            }
          }
          const displayTranscript = event.results[event.results.length - 1]?.[0]?.transcript || "";
          this.onTranscript({
            display: displayTranscript.trim(),
            fullAlternatives: recentChunk.trim(),
            isFinal: !!event.results[event.results.length - 1]?.isFinal
          });
        };

        rec.onerror = (event) => {
          if (event.error === "not-allowed" || event.error === "service-not-allowed") {
            this.shouldRun = false;
            this.active = false;
            this._stopMicMeter();
            this.onError("Mikrofonzugriff wurde verweigert. Bitte erlaube das Mikrofon in den Browser-Einstellungen oder nutze Enter.");
            this.onStatusChange({ active: false, supported: true, listening: false, denied: true });
          } else if (event.error === "network") {
            this.onError("Spracherkennung benötigt eine aktive Internetverbindung im Browser.");
          }
        };

        rec.onend = () => {
          this.active = false;
          if (this.shouldRun) {
            // Nahtloser Neustart für lange Freestyle-Sessions
            this.restartTimer = setTimeout(() => this._startRecognition(), 220);
          } else {
            this.onStatusChange({ active: false, supported: true, listening: false });
          }
        };

        this.recognition = rec;
        rec.start();
      } catch (err) {
        this.shouldRun = false;
        this.active = false;
        this.onError("Spracherkennung konnte nicht gestartet werden.");
        this.onStatusChange({ active: false, supported: this.supported, listening: false });
      }
    }

    async _startMicMeter() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;
      try {
        this.micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return;
        this.micCtx = new Ctx();
        const src = this.micCtx.createMediaStreamSource(this.micStream);
        this.micAnalyser = this.micCtx.createAnalyser();
        this.micAnalyser.fftSize = 256;
        src.connect(this.micAnalyser);
        this.micData = new Uint8Array(this.micAnalyser.fftSize);

        const tick = () => {
          if (!this.shouldRun || !this.micAnalyser) return;
          this.micAnalyser.getByteTimeDomainData(this.micData);
          let sumSq = 0;
          for (let i = 0; i < this.micData.length; i++) {
            const norm = (this.micData[i] - 128) / 128;
            sumSq += norm * norm;
          }
          const rms = Math.sqrt(sumSq / this.micData.length);
          const db = rms > 0.0001 ? Math.max(-60, Math.min(0, Math.round(20 * Math.log10(rms)))) : -60;
          const normalized = Math.min(1, rms * 5.2);
          this.onLevelChange({ db, level: normalized });
          this.micRaf = requestAnimationFrame(tick);
        };
        tick();
      } catch (err) {
        // Mikrofon-Pegel ist optional; Web Speech kann trotzdem laufen
      }
    }

    _stopMicMeter() {
      if (this.micRaf) {
        cancelAnimationFrame(this.micRaf);
        this.micRaf = null;
      }
      if (this.micStream) {
        this.micStream.getTracks().forEach(t => t.stop());
        this.micStream = null;
      }
      if (this.micCtx) {
        this.micCtx.close().catch(() => {});
        this.micCtx = null;
      }
      this.micAnalyser = null;
      this.onLevelChange({ db: -60, level: 0 });
    }
  }

  return { SpeechController };
})();
