# RAP ANALYSE – Freestyle Training Studio

**Rap Analyse** ist eine moderne, dunkle, GitHub-Pages-kompatible Web-App für Freestyle-Rap-Training. Beat starten, Wörter und Reime groß auf dem Bildschirm (ideal für den Zweitmonitor) sehen und sofort loslegen.

## Funktionen

- **Automatischer Beat-Player**
  - **24 sofort abspielbare Stereo-MP3-Beats** in 6 Kategorien (**Boom Bap, Trap, Drill, Oldschool, Lo-Fi, Melodic** – je 4 Beats pro Genre) plus direkte **YouTube-Beat-Integration**.
  - Automatische Zufallsauswahl ohne direkte Wiederholung sowie automatischer Wechsel zum nächsten zufälligen Beat am Track-Ende.
  - Interaktive Waveform-Fortschrittsanzeige, Lautstärkeregler, Live-Spektrum, Verlauf (Vorheriger/Nächster Beat) und **Upload eigener Beat-Dateien** (persistent im Browser über IndexedDB gespeichert).
- **5 Generator-Modi**
  1. **Wort bleibt**: Wort bleibt sichtbar, bis es per Button/`Enter` als benutzt markiert oder über die **Web Speech API** (Spracherkennung auf Deutsch) beim Aussprechen automatisch erkannt wird.
  2. **Zeitmodus**: Automatischer Wortwechsel mit einstellbarem Slider von **1 bis 60 Sekunden**, Start/Pause und animiertem Countdown-Ring.
  3. **Endlos-Freestyle**: Freier Flow mit manuellem Wechsel oder optionalem Auto-Wechsel.
  4. **Reim-Modus**: Reine Reime, mehrsilbige Reime und Assonanzen – inkl. Button zum Ausblenden der Reime für schwereres Training.
  5. **Themen-Modus**: Zufälliges Thema mit einstellbarer Themen-Dauer und passenden Wörtern.
  6. **The Rhyme Game**: AABB-Freestyle-Rhythmusspiel im 4/4-Takt mit hüpfendem Beat-Ball, 2-Takt-Einzähler (`-2`, `-1`), über 200 kuratierten deutschen AABB-Reimpaaren, automatischem Half-Time-Support für Trap/Drill und fortlaufendem Scrolling bis der Beat endet.
- **21 Themenwelten + Mix-Modus + Eigene Inhalte**
  - Über 500 kuratierte deutsche Rap-Wörter in 3 Schwierigkeitsgraden (**Leicht, Mittel, Schwer**) inkl. Assoziationen und Reimen.
  - Eigene Kategorien und eigene Wörter direkt in den Einstellungen anlegbar (LocalStorage).
- **Freestyle-Aufnahme & MP3-Download**
  - Nimmt deinen Freestyle über **`● REC`** (oder Taste `V`) oder per **Auto-Aufnahme beim Beat-Start** auf und wandelt ihn direkt im Browser über `lamejs` in eine echte **128kbps `.mp3`-Datei** um.
  - Alle Takes werden lokal im Browser (IndexedDB) inkl. der angezeigten Freestyle-Wörter gespeichert, können sofort wieder angehört und mit einem Klick als `.mp3` heruntergeladen werden (optional inkl. Beat-Mix bei lokalen/hochgeladenen Beats).
- **Freestyle-Challenges & Combo-HUD**
  - 36 abwechslungsreiche Freestyle-Herausforderungen zum Abhaken oder Neu-Auswürfeln (`R`).

## Tastatursteuerung

| Taste | Funktion |
|---|---|
| `Leertaste` | Beat abspielen / pausieren |
| `→` | Nächstes Wort |
| `←` | Vorheriges Wort |
| `Enter` | Wort als benutzt markieren (+Combo) |
| `F` | Vollbildmodus an / aus |
| `R` | Zufällige neue Challenge |
| `M` | Mikrofon / Sprachsteuerung an / aus |
| `H` | Reime ein- / ausblenden (im Reim-Modus) |

## Eigene Beats hinzufügen (YouTube-Links & Dateien)

1. **YouTube-Link direkt in der App**: Klicke unten rechts auf **`+ Beat / YT`**, füge einen beliebigen YouTube-Link (`youtube.com`, `youtu.be`, YouTube Music oder Shorts) ein – Titel, Vorschaubild, BPM und Genre werden automatisch erkannt und der Beat wird sofort in der Bibliothek gespeichert und über die YouTube IFrame API abgespielt.
2. **Audio-Datei direkt in der App**: Im selben Dialog unter **Audio-Datei** eigene `.mp3`/`.wav`/`.ogg`-Dateien hochladen (dauerhaft im Browser über IndexedDB gespeichert).
3. **Dauerhaft im Repository**: Audiodatei in den Ordner `beats/` legen und einen Eintrag in `js/beats-data.js` ergänzen.

## GitHub Pages Deployment

Die Website besteht ausschließlich aus statischem HTML, CSS, JavaScript und lokalen MP3-Dateien – kein Build-Schritt und kein Backend nötig:

1. Repository auf GitHub erstellen und alle Dateien hochladen.
2. In den Repository-Einstellungen unter **Settings → Pages** als Quelle den Branch `main` (`/root`) auswählen.
3. Fertig – die Seite ist sofort live!
