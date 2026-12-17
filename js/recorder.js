// Freestyle-Studio-Recorder mit echtem Client-Side MP3-Encoding (lamejs)
// Speichert Aufnahmen lokal in IndexedDB + direkter .mp3 Download (100% offline / GitHub Pages kompatibel)
window.RapRecorder = (function () {
  function floatToInt16(float32) {
    const out = new Int16Array(float32.length);
    for (let i = 0; i < float32.length; i++) {
      const s = Math.max(-1, Math.min(1, float32[i]));
      out[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
    }
    return out;
  }

  function mergeFloat32Chunks(chunks, totalLength) {
    const result = new Float32Array(totalLength);
    let offset = 0;
    for (const chunk of chunks) {
      result.set(chunk, offset);
      offset += chunk.length;
    }
    return result;
  }

  // Enkodiert Mono oder Stereo Float32-PCM direkt in ein echtes 128kbps MP3-Blob via lamejs
  function encodeToMp3Blob(leftFloat, rightFloat, sampleRate, kbps = 128) {
    if (!window.lamejs || !window.lamejs.Mp3Encoder) {
      throw new Error("MP3-Encoder (lamejs) ist nicht geladen.");
    }
    const channels = rightFloat ? 2 : 1;
    const mp3encoder = new window.lamejs.Mp3Encoder(channels, sampleRate, kbps);
    const left16 = floatToInt16(leftFloat);
    const right16 = rightFloat ? floatToInt16(rightFloat) : null;

    const blockSize = 1152;
    const mp3Chunks = [];

    for (let i = 0; i < left16.length; i += blockSize) {
      const leftSlice = left16.subarray(i, i + blockSize);
      let mp3buf;
      if (channels === 2) {
        const rightSlice = right16.subarray(i, i + blockSize);
        mp3buf = mp3encoder.encodeBuffer(leftSlice, rightSlice);
      } else {
        mp3buf = mp3encoder.encodeBuffer(leftSlice);
      }
      if (mp3buf && mp3buf.length > 0) {
        mp3Chunks.push(new Uint8Array(mp3buf));
      }
    }

    const tail = mp3encoder.flush();
    if (tail && tail.length > 0) {
      mp3Chunks.push(new Uint8Array(tail));
    }

    return new Blob(mp3Chunks, { type: "audio/mpeg" });
  }

  function sanitizeFilename(name) {
    return String(name || "rap-analyse-freestyle")
      .toLowerCase()
      .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "rap-analyse-freestyle";
  }

  class FreestyleRecorder {
    constructor(options = {}) {
      this.onStateChange = options.onStateChange || (() => {});
      this.onSaved = options.onSaved || (() => {});
      this.onError = options.onError || (() => {});

      this.isRecording = false;
      this.isEncoding = false;
      this.startedAt = 0;
      this.timerInterval = null;

      this.audioCtx = null;
      this.micStream = null;
      this.processorNode = null;
      this.silentGain = null;

      this.leftChunks = [];
      this.rightChunks = [];
      this.totalSamples = 0;
      this.sampleRate = 44100;
      this.isStereo = false;

      // Metadaten des laufenden Takes
      this.sessionMeta = {
        beatTitle: "",
        mode: "",
        words: [],
        mixedWithBeat: false
      };
    }

    addWordToTake(word) {
      if (!this.isRecording || !word) return;
      const clean = String(word).trim();
      if (!clean) return;
      if (this.sessionMeta.words[this.sessionMeta.words.length - 1] !== clean) {
        this.sessionMeta.words.push(clean);
      }
    }

    async start({ beatTitle = "", mode = "", currentWord = "", beatStream = null, mixBeat = false } = {}) {
      if (this.isRecording || this.isEncoding) return false;

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        this.onError("Mikrofon-Aufnahme wird von diesem Browser nicht unterstützt.");
        return false;
      }

      try {
        this.micStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: !mixBeat,
            noiseSuppression: true,
            autoGainControl: true
          }
        });

        const Ctx = window.AudioContext || window.webkitAudioContext;
        this.audioCtx = new Ctx();
        if (this.audioCtx.state === "suspended") {
          await this.audioCtx.resume();
        }
        this.sampleRate = this.audioCtx.sampleRate || 44100;

        const micSource = this.audioCtx.createMediaStreamSource(this.micStream);
        const micGain = this.audioCtx.createGain();
        micGain.gain.value = 1.15;

        const mixBus = this.audioCtx.createGain();
        mixBus.gain.value = 1.0;
        micSource.connect(micGain);
        micGain.connect(mixBus);

        let actuallyMixed = false;
        if (mixBeat && beatStream) {
          try {
            const beatSource = this.audioCtx.createMediaStreamSource(beatStream);
            const beatGain = this.audioCtx.createGain();
            beatGain.gain.value = 0.72;
            beatSource.connect(beatGain);
            beatGain.connect(mixBus);
            actuallyMixed = true;
          } catch (e) {
            actuallyMixed = false;
          }
        }

        this.isStereo = actuallyMixed;
        const chCount = this.isStereo ? 2 : 1;

        this.leftChunks = [];
        this.rightChunks = [];
        this.totalSamples = 0;

        // ScriptProcessorNode für universelle Browser- & file://-Kompatibilität
        this.processorNode = this.audioCtx.createScriptProcessor(4096, chCount, chCount);
        this.processorNode.onaudioprocess = (ev) => {
          if (!this.isRecording) return;
          const inL = ev.inputBuffer.getChannelData(0);
          this.leftChunks.push(new Float32Array(inL));
          if (this.isStereo && ev.inputBuffer.numberOfChannels > 1) {
            const inR = ev.inputBuffer.getChannelData(1);
            this.rightChunks.push(new Float32Array(inR));
          }
          this.totalSamples += inL.length;
        };

        // Stummschaltung am Ausgang verhindert Rückkopplung/Echo über Lautsprecher
        this.silentGain = this.audioCtx.createGain();
        this.silentGain.gain.value = 0;

        mixBus.connect(this.processorNode);
        this.processorNode.connect(this.silentGain);
        this.silentGain.connect(this.audioCtx.destination);

        this.sessionMeta = {
          beatTitle: beatTitle || "Ohne Beat",
          mode: mode || "",
          words: currentWord ? [currentWord] : [],
          mixedWithBeat: actuallyMixed
        };

        this.isRecording = true;
        this.startedAt = Date.now();

        this.timerInterval = setInterval(() => {
          this.onStateChange(this.getStatus());
        }, 250);

        this.onStateChange(this.getStatus());
        return true;
      } catch (err) {
        this._cleanupAudio();
        if (err && (err.name === "NotAllowedError" || err.name === "PermissionDeniedError")) {
          this.onError("Mikrofonzugriff wurde verweigert. Bitte erlaube das Mikrofon im Browser für die Aufnahme.");
        } else {
          this.onError("Aufnahme konnte nicht gestartet werden: " + (err?.message || "Unbekannter Fehler"));
        }
        return false;
      }
    }

    async stopAndSave() {
      if (!this.isRecording) return null;

      this.isRecording = false;
      clearInterval(this.timerInterval);
      this.timerInterval = null;

      const durationSec = Math.max(0.5, this.totalSamples / this.sampleRate);
      const leftChunks = this.leftChunks;
      const rightChunks = this.rightChunks;
      const totalSamples = this.totalSamples;
      const sampleRate = this.sampleRate;
      const isStereo = this.isStereo;
      const meta = { ...this.sessionMeta };

      this._cleanupAudio();

      if (totalSamples < sampleRate * 0.4) {
        this.onStateChange(this.getStatus());
        this.onError("Aufnahme war zu kurz und wurde verworfen.");
        return null;
      }

      this.isEncoding = true;
      this.onStateChange(this.getStatus());

      try {
        // Kleiner Tick, damit UI „MP3 wird erstellt...“ rendern kann
        await new Promise(r => setTimeout(r, 40));

        const leftPCM = mergeFloat32Chunks(leftChunks, totalSamples);
        const rightPCM = isStereo && rightChunks.length > 0
          ? mergeFloat32Chunks(rightChunks, totalSamples)
          : null;

        const mp3Blob = encodeToMp3Blob(leftPCM, rightPCM, sampleRate, 128);

        const now = new Date();
        const pad = (n) => String(n).padStart(2, "0");
        const dateLabel = `${pad(now.getDate())}.${pad(now.getMonth() + 1)}. ${pad(now.getHours())}:${pad(now.getMinutes())}`;
        const beatPart = meta.beatTitle ? ` – ${meta.beatTitle}` : "";

        const record = {
          id: "rec_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6),
          title: `Freestyle${beatPart} (${dateLabel})`,
          beatTitle: meta.beatTitle,
          mode: meta.mode,
          words: meta.words.slice(0, 40),
          mixedWithBeat: meta.mixedWithBeat,
          duration: durationSec,
          sizeBytes: mp3Blob.size,
          createdAt: Date.now(),
          blob: mp3Blob
        };

        await window.RapStorage.saveRecording(record);
        this.isEncoding = false;
        this.onStateChange(this.getStatus());
        this.onSaved(record);
        return record;
      } catch (err) {
        console.error("MP3 Encoding Fehler:", err);
        this.isEncoding = false;
        this.onStateChange(this.getStatus());
        this.onError("Fehler beim Erstellen der MP3-Datei.");
        return null;
      }
    }

    _cleanupAudio() {
      if (this.processorNode) {
        try { this.processorNode.disconnect(); } catch (e) {}
        this.processorNode.onaudioprocess = null;
        this.processorNode = null;
      }
      if (this.silentGain) {
        try { this.silentGain.disconnect(); } catch (e) {}
        this.silentGain = null;
      }
      if (this.micStream) {
        this.micStream.getTracks().forEach(t => t.stop());
        this.micStream = null;
      }
      if (this.audioCtx) {
        this.audioCtx.close().catch(() => {});
        this.audioCtx = null;
      }
      this.leftChunks = [];
      this.rightChunks = [];
      this.totalSamples = 0;
    }

    getStatus() {
      return {
        isRecording: this.isRecording,
        isEncoding: this.isEncoding,
        elapsedSec: this.isRecording ? (Date.now() - this.startedAt) / 1000 : 0
      };
    }
  }

  function triggerMp3Download(record) {
    if (!record || !record.blob) return;
    const url = URL.createObjectURL(record.blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${sanitizeFilename(record.title)}.mp3`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  return {
    FreestyleRecorder,
    triggerMp3Download
  };
})();
