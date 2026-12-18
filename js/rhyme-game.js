// RAP ANALYSE – THE RHYME GAME (AABB Freestyle-Rhythmus-Spiel synchron zum Beat)
window.RapRhymeGame = (function () {
  const PAIR_COLORS = [
    "rg-orange",
    "rg-cyan",
    "rg-purple",
    "rg-emerald",
    "rg-pink",
    "rg-amber"
  ];

  function shuffle(arr) {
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

  class RhymeGameController {
    constructor(options = {}) {
      this.getPlayer = options.getPlayer || (() => null);
      this.getDifficulty = options.getDifficulty || (() => "alle");
      this.onWordHit = options.onWordHit || (() => {});
      this.onFinish = options.onFinish || (() => {});

      this.isActiveMode = false;
      this.isRunning = false;
      this.isFinished = false;

      // Timing & BPM
      this.baseBpm = 92;
      this.halfTime = false;
      this.manualBpm = null;
      this.audioStartTime = 0; // Audio-Sekunde bei der Spiel-Start (Takt -2, Beat 1) beginnt
      this.elapsedGameSec = 0; // Fallback / aktueller Spiel-Fortschritt in Sekunden

      // Zeilen-Daten: Index 0 = Takt -2, Index 1 = Takt -1, Index 2 = Takt 1, Index 3 = Takt 2, ...
      this.rows = [];
      this.pairDeck = [];
      this.colorCursor = 0;
      this.lastRenderedTopIdx = -1;
      this.lastStepKey = "";
      this.barsCompleted = 0;
      this.pairsCompleted = 0;
      this.usedWordsInRun = [];

      // DOM Refs (werden bei mount() gesetzt)
      this.els = {};
    }

    mount(els) {
      this.els = els || {};
      this.resetBoard(false);
    }

    setActiveMode(active) {
      this.isActiveMode = !!active;
      if (active) {
        this.syncBpmFromCurrentBeat(false);
        if (!this.rows.length) {
          this.resetBoard(false);
        }
        this.renderToolbar();
      }
    }

    getEffectiveBpm() {
      const raw = this.manualBpm || this.baseBpm || 92;
      return this.halfTime ? Math.max(45, raw / 2) : raw;
    }

    syncBpmFromCurrentBeat(preserveManual = false) {
      const player = this.getPlayer();
      const beat = player?.currentBeat;
      const detected = (beat && beat.bpm && beat.bpm >= 50) ? beat.bpm : 92;
      this.baseBpm = detected;
      if (!preserveManual) {
        this.manualBpm = null;
        // Schnelle Trap/Drill/Melodic Beats (>= 118 BPM) automatisch im Half-Time-Rap-Groove (z.B. 140 -> 70 BPM)
        this.halfTime = detected >= 118;
      }
      this.renderToolbar();
    }

    adjustBpm(delta) {
      const current = this.manualBpm || this.baseBpm || 92;
      this.manualBpm = Math.max(55, Math.min(200, current + delta));
      this.renderToolbar();
    }

    toggleHalfTime() {
      this.halfTime = !this.halfTime;
      this.renderToolbar();
    }

    // Setzt den Takt-Anfang (Beat 1 der aktuellen Zeile) genau auf die aktuelle Beat-Position
    snapToBeatOne() {
      const player = this.getPlayer();
      if (!player) return;
      const status = player.getStatus();
      const bpm = this.getEffectiveBpm();
      const secPerBeat = 60 / bpm;
      const currentTotalBeats = Math.max(0, (status.currentTime - this.audioStartTime) / secPerBeat);
      const currentBarIdx = Math.floor(currentTotalBeats / 4);
      this.audioStartTime = status.currentTime - (currentBarIdx * 4 * secPerBeat);
      this.lastStepKey = "";
    }

    _refillPairDeck() {
      const diff = this.getDifficulty();
      let pool = (window.RAP_RHYME_PAIRS || []).map(p => ({
        a: p[0],
        b: p[1],
        difficulty: p[2] || "mittel"
      }));

      if (diff && diff !== "alle") {
        const filtered = pool.filter(p => p.difficulty === diff);
        if (filtered.length >= 12) pool = filtered;
      }

      this.pairDeck = shuffle(pool);
    }

    _nextRhymePair() {
      if (!this.pairDeck.length) this._refillPairDeck();
      const pair = this.pairDeck.shift();
      // Zufällig entscheiden, welches Wort zuerst kommt, für noch mehr Abwechslung
      if (Math.random() < 0.5) {
        return { w1: pair.a, w2: pair.b };
      }
      return { w1: pair.b, w2: pair.a };
    }

    _ensureRows(targetCount) {
      while (this.rows.length < targetCount) {
        const idx = this.rows.length;
        if (idx === 0) {
          this.rows.push({ index: 0, barNum: -2, isCountIn: true, word: "", color: "", hit: false });
        } else if (idx === 1) {
          this.rows.push({ index: 1, barNum: -1, isCountIn: true, word: "", color: "", hit: false });
        } else {
          // Immer ein AABB-Paar (2 aufeinanderfolgende Takte mit gleichem Reim & gleicher Farbe) erzeugen
          const pair = this._nextRhymePair();
          const color = PAIR_COLORS[this.colorCursor % PAIR_COLORS.length];
          this.colorCursor++;
          const barA = idx - 1;     // Takt 1, 3, 5, ...
          const barB = idx;         // Takt 2, 4, 6, ...
          this.rows.push({ index: idx,     barNum: barA, isCountIn: false, word: pair.w1, color, pairPos: "A1", hit: false });
          this.rows.push({ index: idx + 1, barNum: barB, isCountIn: false, word: pair.w2, color, pairPos: "A2", hit: false });
        }
      }
    }

    resetBoard(keepColorSeed = false) {
      this.isRunning = false;
      this.isFinished = false;
      this.rows = [];
      this.pairDeck = [];
      if (!keepColorSeed) this.colorCursor = 0;
      this.lastRenderedTopIdx = -1;
      this.lastStepKey = "";
      this.barsCompleted = 0;
      this.pairsCompleted = 0;
      this.usedWordsInRun = [];
      this.audioStartTime = 0;
      this.elapsedGameSec = 0;

      this._ensureRows(14);
      this._renderVisibleRows(0, 0, -1);
      this._hideFinishOverlay();
      this._resetBallPosition();
      this.renderToolbar();
    }

    startNewRun(restartBeatFromZero = true) {
      const player = this.getPlayer();
      this.syncBpmFromCurrentBeat(true);
      this.resetBoard(false);
      this.isRunning = true;
      this.isFinished = false;

      if (player) {
        if (restartBeatFromZero) {
          player.seekToFraction(0);
          this.audioStartTime = 0;
        } else {
          this.audioStartTime = player.getStatus().currentTime || 0;
        }
        player.play();
      }
      this.renderToolbar();
    }

    handleBeatEnded() {
      if (!this.isActiveMode || !this.isRunning) return false;
      this.isRunning = false;
      this.isFinished = true;
      this._showFinishOverlay();
      this.renderToolbar();
      this.onFinish({
        bars: this.barsCompleted,
        pairs: this.pairsCompleted,
        words: [...this.usedWordsInRun]
      });
      return true; // signalisiert Player: Beat-Ende wurde vom Rhyme Game verarbeitet
    }

    onBeatChanged() {
      this.syncBpmFromCurrentBeat(false);
      if (this.isActiveMode) {
        if (this.isFinished || !this.isRunning) {
          this.resetBoard(false);
        } else {
          // Neuer Beat mitten im Spiel -> sauber bei Takt -2 neu starten
          this.resetBoard(false);
          this.isRunning = true;
          this.audioStartTime = 0;
        }
        this.renderToolbar();
      }
    }

    renderToolbar() {
      if (!this.els.bpmVal) return;
      const eff = Math.round(this.getEffectiveBpm());
      const raw = Math.round(this.manualBpm || this.baseBpm || 92);
      this.els.bpmVal.textContent = this.halfTime ? `${eff} BPM (½× von ${raw})` : `${eff} BPM`;

      if (this.els.halfTimeBtn) {
        this.els.halfTimeBtn.classList.toggle("active-toggle", this.halfTime);
        this.els.halfTimeBtn.textContent = this.halfTime ? "Half-Time: AN" : "Half-Time: AUS";
      }

      if (this.els.startBtn) {
        const player = this.getPlayer();
        const playing = !!(player && player.isPlaying && this.isRunning);
        this.els.startBtn.textContent = playing ? "↻ Neu starten" : "▶ Rhyme Game starten";
      }

      if (this.els.barStat) {
        this.els.barStat.textContent = `Takte: ${this.barsCompleted} • Paare: ${this.pairsCompleted}`;
      }
    }

    _showFinishOverlay() {
      const ov = this.els.finishOverlay;
      if (!ov) return;
      const player = this.getPlayer();
      const beatName = player?.currentBeat?.title || "Beat";
      if (this.els.finishSummary) {
        this.els.finishSummary.innerHTML = `
          <strong>${this.barsCompleted} Takte</strong> &bull; <strong>${this.pairsCompleted} AABB-Reimpaare</strong> auf <em>${escapeHtml(beatName)}</em>
        `;
      }
      ov.classList.remove("hidden");
    }

    _hideFinishOverlay() {
      this.els.finishOverlay?.classList.add("hidden");
    }

    _resetBallPosition() {
      const ball = this.els.ball;
      if (!ball) return;
      ball.style.opacity = "0.55";
      ball.style.transform = "translate3d(0px, 0px, 0px)";
    }

    _renderVisibleRows(topIdx, activeRowIdx, activeCol) {
      const grid = this.els.grid;
      if (!grid) return;

      this._ensureRows(topIdx + 9);

      // Nur DOM neu aufbauen, wenn das 5-Zeilen-Fenster weitergerückt ist
      if (topIdx !== this.lastRenderedTopIdx) {
        this.lastRenderedTopIdx = topIdx;
        const slice = this.rows.slice(topIdx, topIdx + 5);
        grid.innerHTML = slice.map((row, slot) => {
          const isPast = row.index < activeRowIdx;
          const isCurrent = row.index === activeRowIdx;
          const rowCls = [
            "rg-row",
            row.isCountIn ? "is-countin" : "",
            isPast ? "is-past" : "",
            isCurrent ? "is-current" : ""
          ].filter(Boolean).join(" ");

          const wordTileCls = row.isCountIn
            ? "rg-cell"
            : `rg-cell rg-word-cell ${row.color}${row.hit ? " is-hit" : ""}`;

          return `
            <div class="${rowCls}" data-row-index="${row.index}" data-slot="${slot}">
              <span class="rg-bar-num left">${row.barNum}</span>
              <div class="rg-cells">
                <div class="rg-cell" data-col="0"></div>
                <div class="rg-cell" data-col="1"></div>
                <div class="rg-cell" data-col="2"></div>
                <div class="${wordTileCls}" data-col="3">
                  ${row.word ? `<span class="rg-word-text">${escapeHtml(row.word)}</span>` : ""}
                </div>
              </div>
              <span class="rg-bar-num right">${row.barNum}</span>
            </div>
          `;
        }).join("");
      }

      // Aktive Zeile + aktiven Beat-Block markieren
      const rowEls = grid.querySelectorAll(".rg-row");
      rowEls.forEach(rEl => {
        const rIdx = parseInt(rEl.dataset.rowIndex, 10);
        rEl.classList.toggle("is-past", rIdx < activeRowIdx);
        rEl.classList.toggle("is-current", rIdx === activeRowIdx);

        const cells = rEl.querySelectorAll(".rg-cell");
        cells.forEach((cEl, cIdx) => {
          const isLit = rIdx === activeRowIdx && cIdx === activeCol;
          cEl.classList.toggle("is-lit", isLit);
          if (cIdx === 3 && this.rows[rIdx]?.hit) {
            cEl.classList.add("is-hit");
          }
        });
      });
    }

    _updateBallPhysics(activeRowIdx, colIdx, beatFrac) {
      const ball = this.els.ball;
      const grid = this.els.grid;
      if (!ball || !grid) return;

      const activeRowEl = grid.querySelector(`.rg-row[data-row-index="${activeRowIdx}"]`);
      if (!activeRowEl) return;

      const currCell = activeRowEl.querySelector(`.rg-cell[data-col="${colIdx}"]`);
      if (!currCell) return;

      const nextCol = (colIdx + 1) % 4;
      const nextRowEl = nextCol === 0
        ? grid.querySelector(`.rg-row[data-row-index="${activeRowIdx + 1}"]`) || activeRowEl
        : activeRowEl;
      const nextCell = nextRowEl.querySelector(`.rg-cell[data-col="${nextCol}"]`) || currCell;

      const boardRect = this.els.boardWrap.getBoundingClientRect();
      const c1 = currCell.getBoundingClientRect();
      const c2 = nextCell.getBoundingClientRect();

      const x1 = c1.left - boardRect.left + c1.width / 2;
      const y1 = c1.top - boardRect.top - 10;
      const x2 = c2.left - boardRect.left + c2.width / 2;
      const y2 = c2.top - boardRect.top - 10;

      // Sanfte Parabel-Flugbahn zwischen den Beat-Blöcken
      const t = Math.max(0, Math.min(1, beatFrac));
      const x = x1 + (x2 - x1) * t;
      const linearY = y1 + (y2 - y1) * t;
      const arcHeight = nextCol === 0 ? 44 : 34;
      const y = linearY - Math.sin(t * Math.PI) * arcHeight;

      ball.style.opacity = "1";
      ball.style.transform = `translate3d(${(x - 13).toFixed(1)}px, ${(y - 13).toFixed(1)}px, 0px)`;
    }

    // Wird jeden Frame (~60fps) von app.js aufgerufen
    tick() {
      if (!this.isActiveMode) return;
      const player = this.getPlayer();
      if (!player) return;

      const status = player.getStatus();

      // Wenn der Nutzer im Rhyme-Game-Tab einfach Play am Beat-Player drückt, startet das Spiel automatisch mit!
      if (status.isPlaying && !this.isRunning && !this.isFinished) {
        this.isRunning = true;
        this.audioStartTime = status.currentTime < 1.5 ? 0 : status.currentTime;
        this.renderToolbar();
      }

      if (!this.isRunning || !status.isPlaying) {
        return;
      }

      const bpm = this.getEffectiveBpm();
      const secPerBeat = 60 / bpm;
      const relTime = Math.max(0, status.currentTime - this.audioStartTime);
      this.elapsedGameSec = relTime;

      const totalBeats = relTime / secPerBeat;
      const rowIdx = Math.floor(totalBeats / 4);
      const colIdx = Math.floor(totalBeats % 4);
      const beatFrac = totalBeats - Math.floor(totalBeats);

      // Fenster-Scroll: bis Takt 1 (rowIdx 2) bleibt -2 oben; ab rowIdx 2 bleibt aktive Zeile auf Slot 1 (immer 3 kommende Zeilen sichtbar!)
      const topIdx = rowIdx <= 1 ? 0 : rowIdx - 1;

      const stepKey = `${rowIdx}:${colIdx}`;
      const isNewStep = stepKey !== this.lastStepKey;
      if (isNewStep) {
        this.lastStepKey = stepKey;
        this._ensureRows(rowIdx + 10);

        const activeRow = this.rows[rowIdx];
        // Treffer auf Beat 4 einer Reim-Zeile!
        if (colIdx === 3 && activeRow && !activeRow.isCountIn && !activeRow.hit) {
          activeRow.hit = true;
          this.barsCompleted += 1;
          if (activeRow.pairPos === "A2") {
            this.pairsCompleted += 1;
          }
          this.usedWordsInRun.push(activeRow.word);
          this.onWordHit(activeRow.word, activeRow);
          this.renderToolbar();
        }
      }

      this._renderVisibleRows(topIdx, rowIdx, colIdx);
      this._updateBallPhysics(rowIdx, colIdx, beatFrac);
    }
  }

  return { RhymeGameController };
})();
